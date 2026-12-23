/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";
import { sendGatewayPayload } from "@api/Gateway";
import { addKeyListener, type KeyboardEvent, removeKeyListener } from "@api/Keyboard";
import { addServerListElement } from "@api/ServerList";
import { GuildStore, RelationshipStore, UserStore } from "@api/Stores";
import { copyToClipboard } from "@utils/clipboard";
import { t } from "@utils/i18n";
import { openModal } from "@utils/modal";
import { showToast } from "@utils/native";
import { memberId, openDm } from "@utils/people";
import { isBlocked } from "@utils/places";
import definePlugin from "@utils/types";

import { scorer } from "./match";

const MAX_RESULTS = 60;
// With this many good results, names that are only similar are not looked for.
const ENOUGH = 8;
const REQUEST_GUILD_MEMBERS = 8;

interface Person {
    id: string;
    username: string;
    names: Set<string>;
    nicks: Map<string, string>;
    guilds: Set<string>;
    friend: boolean;
}

const people = new Map<string, Person>();
let past = new Map<string, string[]>();
let guildNames = new Map<string, string>();
let results: Person[] = [];
let query = "";
let asking = false;
let drawTimer: number | undefined;
let askTimer: number | undefined;
let answerTimer: number | undefined;
let modal: Equicord.CustomModalHandle | undefined;
let removeButton: (() => void) | undefined;

function add(user: Record<string, any> | undefined, guildId?: string, nick?: string | null): Person | undefined {
    if (!user?.id || user.bot || user.id === UserStore.getCurrentUser()?.id) return undefined;
    let person = people.get(user.id);
    if (!person) {
        if (!user.username) user = UserStore.getUser(user.id) ?? user;
        person = { id: user.id, username: user.username ?? "", names: new Set(), nicks: new Map(), guilds: new Set(), friend: false };
        people.set(person.id, person);
    }
    if (user.username) person.username = user.username;
    for (const name of [user.global_name, user.globalName, user.username]) if (name) person.names.add(name);
    if (guildId) person.guilds.add(guildId);
    if (guildId && nick) person.nicks.set(guildId, nick);
    return person;
}

/** Everybody Phoenix knows now. Those who write or that Discord finds later are added as they come. */
function collect() {
    guildNames = new Map();
    for (const guild of GuildStore.getGuilds()) {
        guildNames.set(guild.id, guild.name ?? guild.id);
        for (const member of guild.members ?? []) add(member.user ?? { id: memberId(member) }, guild.id, member.nick);
    }
    for (const person of people.values()) person.friend = false;
    for (const [list, friend] of [[RelationshipStore.getFriends(), true], [RelationshipStore.getBlocked(), false]] as const) {
        for (const relation of list) {
            const id = relation.user_id ?? relation.id;
            const person = add(relation.user ?? UserStore.getUser(id) ?? { id });
            if (!person) continue;
            person.friend = friend;
            if (relation.nickname) person.names.add(relation.nickname);
        }
    }
}

/** The old names that NameHistory keeps, when it is in use. */
async function collectPast() {
    past = new Map();
    if (!equicord.PluginManager.isPluginEnabled("NameHistory")) return;
    const saved = await DataStore.get<Record<string, { h?: { kind: string; old: string | null; }[]; }>>("NameHistory_v1");
    for (const [id, { h = [] }] of Object.entries(saved ?? {})) {
        const names = h.flatMap(change => change.kind !== "avatar" && change.old ? [change.old] : []);
        if (names.length) past.set(id, [...new Set(names)].reverse());
    }
}

const oldNames = (person: Person) => (past.get(person.id) ?? []).filter(name => !person.names.has(name) && ![...person.nicks.values()].includes(name));

function find(): Person[] {
    const exact = search(true);
    return exact.length >= ENOUGH ? exact : search(false);
}

function search(exact: boolean): Person[] {
    const score = scorer(query, exact);
    const found: { person: Person; score: number; }[] = [];
    const end = Date.now() + (exact ? 400 : 200);
    for (const person of people.values()) {
        // Better to leave some out than to hold Discord.
        if (Date.now() > end) break;
        let best = 0;
        for (const name of [...person.names, ...person.nicks.values(), ...past.get(person.id) ?? []]) best = Math.max(best, score(name));
        if (best) found.push({ person, score: best });
    }
    return found
        .sort((a, b) => b.score - a.score || Number(b.person.friend) - Number(a.person.friend) || b.person.guilds.size - a.person.guilds.size)
        .slice(0, MAX_RESULTS)
        .map(({ person }) => person);
}

/** Phoenix only has a few members of each server, Discord knows the rest. */
function askServers() {
    const text = query.trim().replace(/^@/, "");
    if (text.length < 2 || !modal) return void (asking = false);
    const ids = [...guildNames.keys()];
    for (let start = 0; start < ids.length; start += 100) {
        sendGatewayPayload(REQUEST_GUILD_MEMBERS, { guild_id: ids.slice(start, start + 100), query: text, limit: 10, presences: false });
    }
    clearTimeout(answerTimer);
    answerTimer = setTimeout(() => {
        asking = false;
        draw();
    }, 2500);
}

const muted = (text: string): Equicord.UiNode => ({ type: "text", text, size: 12, color: "muted" });

function row(person: Person, index: number): Equicord.UiNode {
    const names = [...person.names].filter(name => name !== person.username);
    const nicks = [...new Set(person.nicks.values())].filter(name => !person.names.has(name));
    const before = oldNames(person);
    const guilds = [...person.guilds].map(id => guildNames.get(id) ?? id);
    const blocked = isBlocked(person.id);
    const name = names[0] ?? nicks[0] ?? (person.username || person.id);
    return {
        type: "row", gap: 12, align: "center", padding: 8, radius: 8, hover: true,
        children: [
            { type: "avatar", userId: person.id, name, size: 36 },
            {
                type: "stack", gap: 2, flexGrow: 1,
                children: [
                    {
                        type: "row", gap: 8, wrap: true,
                        children: [
                            { type: "text", text: name, weight: 600 },
                            ...person.friend ? [{ type: "badge" as const, text: t("friend"), color: "positive" }] : [],
                            ...blocked ? [{ type: "badge" as const, text: t("blocked"), color: "danger" }] : [],
                        ],
                    },
                    muted([
                        person.username && `@${person.username}`,
                        nicks.length && `${t("nicknames")}: ${nicks.slice(0, 3).join(", ")}`,
                        before.length && `${t("before")}: ${before.slice(0, 3).join(", ")}`,
                    ].filter(Boolean).join(" · ")),
                    ...guilds.length ? [muted(guilds.slice(0, 4).join(", ") + (guilds.length > 4 ? ` +${guilds.length - 4}` : ""))] : [],
                ],
            },
            { type: "button", id: `dm-${index}`, label: "Message", size: "small", action: `dm:${index}` },
            { type: "button", id: `id-${index}`, label: "Copy ID", variant: "secondary", size: "small", action: `id:${index}` },
        ],
    };
}

function body(): Equicord.UiNode {
    const searching = query.trim() !== "";
    results = searching ? find() : [];
    let status = "";
    if (!searching) status = t("Username, display name or nickname in any server.");
    else if (asking) status = t("Searching in your servers…");
    else if (!results.length) status = t("Nobody has that name.");
    return {
        type: "stack", gap: 12,
        children: [
            muted(t("In your {} servers, your friends and blocked people", guildNames.size)),
            { type: "input", id: "query", value: query, placeholder: "Write a bit of their name…", action: "query" },
            ...status ? [muted(status)] : [],
            ...results.length ? [{ type: "scroll" as const, id: "people", height: 420, gap: 2, children: results.map(row) }] : [],
        ],
    };
}

function draw() {
    clearTimeout(drawTimer);
    drawTimer = undefined;
    modal?.update({ body: body() });
}

function drawSoon(wait: number) {
    if (modal) drawTimer ??= setTimeout(draw, wait);
}

function onAction(action: string, value = "") {
    if (action === "query") {
        query = value;
        asking = query.trim().replace(/^@/, "").length >= 2;
        clearTimeout(askTimer);
        clearTimeout(answerTimer);
        askTimer = setTimeout(askServers, 400);
        clearTimeout(drawTimer);
        drawTimer = undefined;
        return drawSoon(120);
    }
    const [name, index] = action.split(":");
    const person = results[Number(index)];
    if (!person) return;
    if (name === "dm") {
        modal?.close();
        void openDm(person.id);
    } else if (name === "id" && copyToClipboard?.(person.id)) showToast?.(t("ID copied"), "success");
}

function openSearch() {
    // A window closed by a press outside it says nothing, so the last one may be long gone.
    modal?.close();
    query = "";
    asking = false;
    collect();
    void collectPast().then(() => drawSoon(0));
    const opened = openModal({
        title: t("Find people"),
        size: "lg",
        body: body(),
        footer: [{ id: "close", label: "Close", variant: "secondary", action: "__eq_close__" }],
        onAction,
        onClose() {
            if (modal === opened) modal = undefined;
        },
    });
    modal = opened;
}

function onKey(event: KeyboardEvent) {
    if (!event.ctrlKey || !event.shiftKey || event.altKey || event.code !== "KeyB" || event.repeat) return;
    event.preventDefault();
    openSearch();
}

definePlugin({
    name: "PeopleSearch",
    description: "Finds anyone in your servers by a bit of their name, and opens a direct message with them.",
    authors: [{ name: "ccrccne" }],
    tags: ["Friends", "Servers", "Utility"],

    toolboxActions: { "Find people": openSearch },

    gateway: {
        MESSAGE_CREATE({ author, member, guild_id: guildId, webhook_id: webhook }) {
            if (guildId && !webhook) add(author, guildId, member?.nick);
        },
        GUILD_MEMBERS_CHUNK({ members, guild_id: guildId }) {
            for (const member of members ?? []) add(member.user, guildId, member.nick);
            drawSoon(200);
        },
        GUILD_MEMBER_LIST_UPDATE({ ops, guild_id: guildId }) {
            for (const op of ops ?? []) {
                for (const item of op.items ?? [op.item]) add(item?.member?.user, guildId, item?.member?.nick);
            }
        },
    },

    start() {
        removeButton = addServerListElement("people-search", {
            icon: "icons/MagnifyingGlass.svg",
            label: t("Find people"),
            tooltip: `${t("Find people")} (Ctrl+Shift+B)`,
            onClick: openSearch,
        });
        addKeyListener("keydown", onKey);
    },

    stop() {
        removeButton?.();
        removeButton = undefined;
        removeKeyListener("keydown", onKey);
        modal?.close();
        modal = undefined;
        for (const timer of [drawTimer, askTimer, answerTimer]) clearTimeout(timer);
        drawTimer = askTimer = answerTimer = undefined;
        people.clear();
    },
});
