/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";
import { definePluginSettings } from "@api/Settings";
import { ChannelStore, GuildStore, UserStore } from "@api/Stores";
import { t } from "@utils/i18n";
import { confirmAction, openModal } from "@utils/modal";
import { channelName, directChannels, formatDate, isBlocked, jumpTo, plain, recipientIds, userNames } from "@utils/places";
import definePlugin, { OptionType } from "@utils/types";

import { buildSources, type Reading, scan, sourceKeys, type SourceState } from "./scanner";
import { type Entry, type Kind, lengthOf, LongIndex, type Order } from "./store";

const STORE_KEY = "LongestMessages_v1";
const PAGE = 20;
const EXCERPT = 400;

const ORDERS: [Order, string][] = [
    ["longest", "Longest first"],
    ["shortest", "Shortest first"],
    ["new", "Newest first"],
    ["old", "Oldest first"],
];

const settings = definePluginSettings({
    minLen: {
        type: OptionType.NUMBER,
        description: "Characters a message needs to be in the list",
        default: 150,
        min: 0,
    },
});

interface Place { key: string; name: string; plain: string; }

let index = new LongIndex();
let states: Record<string, SourceState> = {};
let loaded = false;
let saveTimer: number | undefined;
let drawTimer: number | undefined;
let reading: Reading | undefined;

let modal: Equicord.CustomModalHandle | undefined;
let filters = startFilters();
let page = 0;
let expanded = new Set<string>();
let shown: Entry[] = [];
let places: Place[] = [];
let matches: Place[] = [];
let personInput = 0; // a new id gives an empty input
let placeInput = 0;
let people = new Map<string, string[]>();

function startFilters() {
    return { kind: "toMe" as Kind, order: "longest" as Order, place: "all", placeText: "", person: "", personId: "", text: "" };
}

const myId = () => UserStore.getCurrentUser()?.id as string | undefined;

function save() {
    clearTimeout(saveTimer);
    saveTimer = undefined;
    return DataStore.set(STORE_KEY, { entries: [...index.entries.values()], states });
}

function saveSoon() {
    saveTimer ??= setTimeout(() => void save(), 10_000);
}

/** Keeps a message that you wrote or that was written to you. True when the list changed. */
function addMessage(message: Record<string, any>, guildId: string | null): boolean {
    const { id, author, channel_id: channelId, content, type = 0 } = message;
    const me = myId();
    if (!me || !id || !author || !content || type !== 0 && type !== 19) return false;
    // Blocked people and muted places are left in on purpose.
    const mine = author.id === me;
    if (!mine && guildId && !message.mentions?.some((user: any) => user?.id === me)) return false;
    return index.add({
        id, channelId, guildId, content,
        authorId: author.id,
        authorName: message.member?.nick || author.global_name || author.username || t("Unknown"),
        length: lengthOf(content),
        time: Date.parse(message.timestamp) || Date.now(),
        kind: mine ? "mine" : "toMe",
    });
}

function live(message: Record<string, any>) {
    if (!loaded || !message?.id || typeof message.content !== "string") return;
    const guildId = message.guild_id ?? ChannelStore.getChannel(message.channel_id)?.guild_id ?? null;
    if (!index.update(message.id, message.content) && !addMessage(message, guildId)) return;
    saveSoon();
    redrawSoon();
}

const busy = () => Boolean(reading && !reading.finished);
const isRead = (place: string) => sourceKeys(place).every(key => states[key]?.complete);

function startReading(place: string) {
    const me = myId();
    if (!me || busy()) return;
    const current: Reading = { cancelled: false, finished: false, done: 0, total: 0, place: "", read: 0, saved: 0 };
    reading = current;
    void scan(buildSources(place, me), states, current, (messages, source) => {
        for (const message of messages) if (addMessage(message, source.guildId)) current.saved++;
        saveSoon();
    }, () => {
        if (current.finished && loaded) {
            index.prune();
            void save();
        }
        redrawSoon();
    });
}

function namesOf(userId: string): string[] {
    let names = people.get(userId);
    if (!names) people.set(userId, names = [...userNames(userId), userId].map(plain));
    return names;
}

/** The other people of a message: who wrote it to you, or who you wrote to in a DM. */
function matchesPerson(entry: Entry, wanted: string): boolean {
    const ids = entry.kind === "toMe" ? [entry.authorId] : entry.guildId ? [] : channelPeople(entry.channelId);
    if (filters.personId) return ids.includes(filters.personId);
    return ids.some(id => namesOf(id).some(name => name.includes(wanted)))
        || entry.kind === "toMe" && plain(entry.authorName).includes(wanted);
}

const recipients = new Map<string, string[]>();
function channelPeople(channelId: string): string[] {
    let ids = recipients.get(channelId);
    if (!ids) recipients.set(channelId, ids = recipientIds(ChannelStore.getChannel(channelId)));
    return ids;
}

function matchesPlace({ guildId, channelId }: Entry): boolean {
    const { place } = filters;
    if (place === "dms") return !guildId;
    if (place === "guilds") return Boolean(guildId);
    return place === "all" || place === `g:${guildId}` || place === `c:${channelId}`;
}

function results(): Entry[] {
    const wanted = plain(filters.person.trim());
    return index.query({
        kind: filters.kind,
        order: filters.order,
        minLength: Number(settings.store.minLen) || 0,
        text: filters.text,
        match: entry => matchesPlace(entry) && (!filters.personId && !wanted || matchesPerson(entry, wanted)),
    });
}

function loadPlaces() {
    people.clear();
    recipients.clear();
    places = [
        ...directChannels().map(id => ({ key: `c:${id}`, name: channelName(id, null) })),
        ...GuildStore.getGuilds().map(guild => ({ key: `g:${guild.id}`, name: String(guild.name) })),
    ].map(place => ({ ...place, plain: plain(place.name) }));
}

function placeName(key: string): string {
    if (key === "all") return t("Everywhere");
    if (key === "dms") return t("Direct messages and groups");
    if (key === "guilds") return t("Servers");
    return places.find(place => place.key === key)?.name ?? (key.startsWith("c:") ? channelName(key.slice(2), null) : t("Server"));
}

const muted = (text: string, size = 13): Equicord.UiNode => ({ type: "text", text, size, color: "muted" });

function placeNodes(): Equicord.UiNode[] {
    const wanted = plain(filters.placeText.trim());
    matches = wanted ? places.filter(place => place.plain.includes(wanted)).slice(0, 6) : [];
    const choice = (key: string): Equicord.UiNode => ({
        type: "button", id: `place-${key}`, label: placeName(key), size: "small",
        variant: filters.place === key ? "primary" : "secondary", action: `place:${key}`,
    });
    const single = filters.place.startsWith("c:") || filters.place.startsWith("g:");
    const nodes: Equicord.UiNode[] = [
        { type: "row", gap: 8, wrap: true, children: [choice("all"), choice("dms"), choice("guilds")] },
        { type: "input", id: `place-text-${placeInput}`, value: filters.placeText, placeholder: "Find a server, chat or group", action: "placeText" },
    ];
    if (matches.length) {
        nodes.push({
            type: "row", gap: 6, wrap: true,
            children: matches.map((place, position) => ({
                type: "row", border: true, radius: 12, paddingX: 8, paddingY: 3, action: `match:${position}`,
                children: [{ type: "text", text: place.name, size: 13 }],
            })),
        });
    }
    nodes.push({
        type: "row", gap: 8,
        children: [
            {
                type: "text", flexGrow: 1, weight: 600, size: 13,
                text: single ? `${placeName(filters.place)} · ${t(isRead(filters.place) ? "read" : "not read yet")}` : placeName(filters.place),
            },
            busy()
                ? { type: "button", id: "stop", label: "Stop", variant: "danger", size: "small", action: "stop" }
                : { type: "button", id: "read", label: "Read old messages", size: "small", action: "read" },
        ],
    });
    if (reading) {
        const { finished, cancelled, done, total, place, read, saved } = reading;
        nodes.push(muted(finished
            ? t(cancelled ? "Stopped: {} messages read, {} saved" : "Done: {} messages read, {} saved", read, saved)
            : t("Reading {} of {} · {} · {} messages read, {} saved", Math.min(done + 1, total), total, place, read, saved)));
    }
    return nodes;
}

function filterNodes(): Equicord.UiNode[] {
    return [
        {
            type: "tabs", active: filters.kind, action: "kind",
            items: [{ id: "toMe", label: t("Written to me") }, { id: "mine", label: t("Written by me") }],
        },
        {
            type: "row", gap: 8,
            children: [
                filters.personId
                    ? { type: "button", id: "person-clear", label: `${userNames(filters.personId)[0] ?? filters.personId} ×`, variant: "secondary", action: "anyone" }
                    : { type: "input", id: `person-${personInput}`, value: filters.person, placeholder: "Person", action: "person" },
                { type: "input", id: "text", value: filters.text, placeholder: "Contains…", action: "text" },
                { type: "input", id: "minimum", value: String(settings.store.minLen || ""), placeholder: "Minimum characters", action: "minimum" },
            ],
        },
        {
            type: "row", gap: 6, wrap: true,
            children: ORDERS.map(([order, label]) => ({
                type: "button", id: `order-${order}`, label, size: "small",
                variant: filters.order === order ? "primary" : "secondary", action: `order:${order}`,
            })),
        },
    ];
}

function messageRow(entry: Entry, position: number): Equicord.UiNode {
    const long = entry.content.length > EXCERPT;
    const open = expanded.has(entry.id);
    const name = entry.kind === "mine" ? t("You") : entry.authorName;
    return {
        type: "row", gap: 12, align: "start", padding: 8, radius: 8, hover: true,
        children: [
            { type: "avatar", userId: entry.authorId, name: entry.authorName, size: 32 },
            {
                type: "stack", gap: 3, flexGrow: 1,
                children: [
                    {
                        type: "row", gap: 8, wrap: true,
                        children: [
                            { type: "text", text: name, weight: 600 },
                            { type: "badge", text: t("{} characters", entry.length), bg: "brand" },
                            ...entry.kind === "toMe" && isBlocked(entry.authorId) ? [{ type: "badge" as const, text: t("blocked"), color: "danger" }] : [],
                            muted(formatDate(entry.time), 12),
                        ],
                    },
                    muted(channelName(entry.channelId, entry.guildId), 12),
                    { type: "markdown", text: long && !open ? `${entry.content.slice(0, EXCERPT)}…` : entry.content },
                ],
            },
            {
                type: "stack", gap: 6,
                children: [
                    { type: "button", id: `go-${position}`, label: "Go", variant: "secondary", size: "small", action: `go:${position}` },
                    ...long ? [{
                        type: "button" as const, id: `more-${position}`, label: open ? "Show less" : "Show all",
                        variant: "secondary" as const, size: "small" as const, action: `more:${position}`,
                    }] : [],
                ],
            },
        ],
    };
}

function resultNodes(): Equicord.UiNode[] {
    const all = results();
    const pages = Math.max(1, Math.ceil(all.length / PAGE));
    page = Math.min(page, pages - 1);
    shown = all.slice(page * PAGE, (page + 1) * PAGE);
    if (!shown.length) {
        return [muted(t(index.entries.size ? "No message matches these filters." : "There are no messages saved yet. Choose a place and read its old messages."))];
    }
    return [
        { type: "scroll", id: "list", height: 300, gap: 4, children: shown.map(messageRow) },
        {
            type: "row", gap: 12, justify: "center",
            children: [
                { type: "button", id: "previous", label: "Previous", variant: "secondary", size: "small", disabled: page === 0, action: "previous" },
                muted(`${t("Page {} of {}", page + 1, pages)} · ${t("Messages: {}", all.length)}`),
                { type: "button", id: "next", label: "Next", variant: "secondary", size: "small", disabled: page + 1 >= pages, action: "next" },
            ],
        },
    ];
}

const body = (): Equicord.UiNode => ({ type: "stack", gap: 10, children: [...placeNodes(), ...filterNodes(), ...resultNodes()] });

const footer = (): Equicord.CustomModalFooterButton[] => [
    ...index.entries.size && !busy() ? [{ id: "forget", label: "Forget saved messages", variant: "danger_secondary" as const, action: "forget" }] : [],
    { id: "close", label: "Close", variant: "secondary", action: "__eq_close__" },
];

function redraw() {
    clearTimeout(drawTimer);
    drawTimer = undefined;
    modal?.update({ body: body(), footer: footer() });
}

function redrawSoon() {
    if (modal) drawTimer ??= setTimeout(redraw, 300);
}

function forget() {
    closeWindow();
    confirmAction({
        title: t("Forget saved messages"),
        body: t("This clears the list in this plugin. You can read the messages again later."),
        confirmText: t("Forget"),
        onConfirm() {
            index.entries.clear();
            states = {};
            reading = undefined;
            void save();
        },
    });
}

function onAction(action: string, value = "") {
    const split = action.indexOf(":");
    const name = split < 0 ? action : action.slice(0, split);
    const argument = split < 0 ? "" : action.slice(split + 1);

    if (name === "go") {
        const entry = shown[Number(argument)];
        if (!entry) return;
        closeWindow();
        return jumpTo(entry);
    }
    if (name === "forget") return forget();
    if (name === "stop") {
        if (reading) reading.cancelled = true;
        return redraw();
    }
    if (name === "read") {
        startReading(filters.place);
        return redraw();
    }
    if (name === "more") {
        const id = shown[Number(argument)]?.id;
        if (id && !expanded.delete(id)) expanded.add(id);
        return redraw();
    }
    if (name === "previous" || name === "next") {
        page = Math.max(0, page + (name === "next" ? 1 : -1));
        return redraw();
    }

    page = 0;
    if (name === "person" || name === "text" || name === "placeText" || name === "minimum") {
        if (name === "minimum") settings.store.minLen = Math.max(0, Math.floor(Number(value)) || 0);
        else filters[name] = value;
        return redrawSoon();
    }
    if (name === "kind") filters.kind = argument as Kind;
    else if (name === "order") filters.order = argument as Order;
    else if (name === "place") filters.place = argument;
    else if (name === "match") {
        filters.place = matches[Number(argument)]?.key ?? filters.place;
        filters.placeText = "";
        placeInput++;
    } else if (name === "anyone") {
        filters.personId = filters.person = "";
        personInput++;
    }
    redraw();
}

function closeWindow() {
    modal?.close();
    modal = undefined;
}

function openWindow(change: Partial<typeof filters> = {}) {
    closeWindow();
    filters = { ...startFilters(), ...change };
    page = 0;
    expanded.clear();
    loadPlaces();
    const opened = openModal({
        title: t("Longest messages"),
        size: "xl",
        body: body(),
        footer: footer(),
        onAction,
        onClose() {
            if (modal === opened) modal = undefined;
        },
    });
    modal = opened;
}

definePlugin({
    name: "LongestMessages",
    description: "Finds the longest messages you wrote and the longest ones written to you.",
    authors: [{ name: "ccrccne" }],
    tags: ["Chat", "Utility"],
    settings,

    toolboxActions: { "Longest messages": () => openWindow() },

    headerBarButton: {
        location: "friends",
        icon: "icons/Transcript.svg",
        render: () => ({ icon: "icons/Transcript.svg", tooltip: t("Longest messages"), onClick: () => openWindow() }),
    },

    contextMenus: {
        "user-context": (children, { userId }) => {
            if (!userId) return;
            const mine = userId === myId();
            children.push([{
                id: "longest-messages",
                label: t(mine ? "My longest messages" : "Their longest messages"),
                onClick: () => openWindow(mine ? { kind: "mine" } : { personId: userId }),
            }]);
        },
        "guild-context": (children, { guildId }) => {
            if (guildId) children.push([{ id: "longest-messages", label: t("Longest messages here"), onClick: () => openWindow({ place: `g:${guildId}` }) }]);
        },
        "gdm-context": (children, { channelId }) => {
            if (channelId) children.push([{ id: "longest-messages", label: t("Longest messages here"), onClick: () => openWindow({ place: `c:${channelId}` }) }]);
        },
    },

    async start() {
        loaded = false;
        const current = index = new LongIndex();
        const saved = await DataStore.get<{ entries?: Entry[]; states?: typeof states; }>(STORE_KEY);
        if (index !== current) return;
        index.load(saved?.entries ?? []);
        states = saved?.states ?? {};
        loaded = true;
    },

    stop() {
        if (reading) reading.cancelled = true;
        reading = undefined;
        closeWindow();
        clearTimeout(drawTimer);
        drawTimer = undefined;
        // Before the file is read there is nothing to save, and saving would empty it.
        if (loaded) void save();
        loaded = false;
        index = new LongIndex();
        states = {};
    },

    gateway: { MESSAGE_CREATE: live, MESSAGE_UPDATE: live },
});
