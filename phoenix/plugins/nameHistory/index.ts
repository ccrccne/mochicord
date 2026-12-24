/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { GuildStore, MessageStore, RelationshipStore, UserStore } from "@api/Stores";
import { t } from "@utils/i18n";
import { openModal } from "@utils/modal";
import { formatDate, userNames } from "@utils/places";
import { memberId } from "@utils/people";
import definePlugin from "@utils/types";

import { createStore, pause, readPeople, turns } from "./store";
import { type Change, createTracker, fromRaw } from "./tracker";

// What a crash loses is seen again.
const SAVE_EVERY = 300_000;

let loaded = false;
// Each start is another one, so what an earlier one was reading stops.
let session = 0;
let readyCame = false;
let saveTimer: number | undefined;
let waiting: (() => void)[] = [];
let catchingUp = false;

const tracker = createTracker(id => {
    store.touch(id);
    saveTimer ??= setTimeout(() => {
        saveTimer = undefined;
        if (loaded) void store.save();
    }, SAVE_EVERY);
});
const store = createStore(tracker.getData);

/** What arrives before the saved names are read waits, or everybody would look new. */
function whenLoaded(run: () => void) {
    if (loaded && !waiting.length) run();
    else waiting.push(run);
}

/** Runs what waits in order, letting the other plugins work in between. */
async function catchUp() {
    if (catchingUp) return;
    catchingUp = true;
    try {
        const rest = turns();
        while (loaded && waiting.length) {
            // It stays in the list while it runs, so what arrives goes after it.
            try {
                waiting[0]();
            } catch (error) {
                console.error("NameHistory:", error);
            }
            waiting.shift();
            await rest();
        }
    } finally {
        catchingUp = false;
    }
}

function person(user: Record<string, any> | undefined) {
    if (!user?.username) return;
    const found = fromRaw(user);
    if (found) tracker.seeUser(found);
}

function member(guildId: string | undefined, data: Record<string, any> | undefined) {
    const id = memberId(data);
    if (!id || data?.user?.bot) return;
    person(data?.user);
    if (guildId && data && "nick" in data) tracker.seeNick(guildId, id, data.nick ?? null);
}

function ready(data: Record<string, any>) {
    readyCame = true;
    inParts(data.users ?? [], person);
    data.guilds?.forEach((guild: Record<string, any>, index: number) => {
        inParts(data.merged_members?.[index] ?? [], one => member(guild.id, one));
    });
    if (loaded) void catchUp();
}

/** An account can bring thousands of people at once. */
function inParts(list: Record<string, any>[], see: (one: Record<string, any>) => void) {
    for (let from = 0; from < list.length; from += 100) {
        waiting.push(() => list.slice(from, from + 100).forEach(one => see(one)));
    }
}

/** Who Discord had already told about when this was turned on. */
async function known() {
    if (readyCame) return;
    for (const guild of GuildStore.getGuilds()) {
        const members = guild.members ?? [];
        for (let from = 0; from <= members.length; from += 250) {
            for (const one of members.slice(from, from + 250)) member(guild.id, one);
            await pause();
            if (!loaded) return;
        }
    }
    for (const relation of RelationshipStore.getFriends()) person(relation.user ?? UserStore.getUser(relation.id));
}

const KINDS = { username: "Username", globalName: "Display name", nick: "Nickname", avatar: "Picture" };

const picture = (id: string, hash: string | null): Equicord.UiNode => ({
    type: "image", size: 40, radius: 20,
    src: hash ? `https://cdn.discordapp.com/avatars/${id}/${hash}.png?size=64` : "https://cdn.discordapp.com/embed/avatars/0.png",
});

const value = (text: string | null, kind: Change["kind"]): Equicord.UiNode => text === null
    ? { type: "text", text: t("(nothing)"), color: "muted" }
    : { type: "text", text: kind === "username" ? `@${text}` : text, weight: 600 };

function changeRow(id: string, change: Change): Equicord.UiNode {
    const place = change.kind === "nick" && change.guildId ? ` · ${GuildStore.getGuild(change.guildId)?.name ?? t("a server you left")}` : "";
    const show = (text: string | null) => change.kind === "avatar" ? picture(id, text) : value(text, change.kind);
    return {
        type: "stack", gap: 4, padding: 8, radius: 8, hover: true,
        children: [
            { type: "text", text: `${t(KINDS[change.kind])}${place} · ${formatDate(change.t)}`, size: 12, color: "muted" },
            { type: "row", gap: 10, wrap: true, children: [show(change.old), { type: "text", text: "→", color: "muted" }, show(change.new)] },
        ],
    };
}

function openHistory(id: string) {
    const record = tracker.get(id);
    const past = tracker.pastNames(id);
    const changes = [...record?.h ?? []].reverse();
    const children: Equicord.UiNode[] = [];
    if (past.length) children.push({ type: "text", text: `${t("Also known as:")} ${past.join(", ")}` });
    if (changes.length) children.push({ type: "scroll", id: "changes", maxHeight: 440, gap: 2, children: changes.map(change => changeRow(id, change)) });
    else {
        const text = record
            ? t("Nothing has changed since I started watching ({}).", formatDate(record.f))
            : t("There is nothing about this person yet. It will be kept from now on.");
        children.push({ type: "text", text, color: "muted" });
    }
    openModal({
        title: `${t("Name history")} · ${userNames(id)[0] ?? record?.u ?? id}`,
        size: "md",
        body: { type: "stack", gap: 10, children },
        footer: [{ id: "close", label: "Close", variant: "secondary", action: "__eq_close__" }],
    });
}

definePlugin({
    name: "NameHistory",
    description: "Keeps the changes of username, display name, nicknames and picture of people. Right click someone → Name history.",
    authors: [{ name: "ccrccne" }],
    tags: ["Friends", "Utility"],

    contextMenus: {
        "user-context"(children, { userId }) {
            if (!userId || UserStore.getUser(userId)?.bot) return;
            const count = tracker.get(userId)?.h.length;
            children.push([{
                id: "vc-name-history",
                label: count ? `${t("Name history")} (${count})` : t("Name history"),
                onClick: () => openHistory(userId),
            }]);
        },
    },

    gateway: {
        READY: ready,
        READY_SUPPLEMENTAL: ready,
        MESSAGE_CREATE: message => whenLoaded(() => {
            if (message.webhook_id) return;
            person(message.author);
            if (message.member) member(message.guild_id, { ...message.member, user: message.author });
        }),
        "equicord:messages-loaded": ({ channelId }) => whenLoaded(() => {
            for (const message of MessageStore.getMessages(channelId)) if (!message.webhook_id) person(message.author);
        }),
        GUILD_MEMBER_ADD: data => whenLoaded(() => member(data.guild_id, data)),
        GUILD_MEMBER_UPDATE: data => whenLoaded(() => member(data.guild_id, data)),
        GUILD_MEMBERS_CHUNK: data => whenLoaded(() => data.members?.forEach((one: Record<string, any>) => member(data.guild_id, one))),
        GUILD_MEMBER_LIST_UPDATE: data => whenLoaded(() => {
            for (const op of data.ops ?? []) {
                for (const item of op.items ?? [op.item]) member(data.guild_id, item?.member);
            }
        }),
        PRESENCE_UPDATE: data => whenLoaded(() => person(data.user)),
        USER_UPDATE: data => whenLoaded(() => person(data)),
        RELATIONSHIP_ADD: data => whenLoaded(() => person(data.user)),
    },

    async start() {
        const mine = ++session;
        const going = () => mine === session;
        tracker.setData({});
        await readPeople(tracker.addData, going);
        if (!going()) return;
        await store.split(going);
        if (!going()) return;
        loaded = true;
        await catchUp();
        if (going()) await known();
    },

    stop() {
        session++;
        clearTimeout(saveTimer);
        saveTimer = undefined;
        if (loaded) store.saveNow();
        loaded = false;
        readyCame = false;
        waiting = [];
    },
});
