/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";
import { showNotification } from "@api/Notifications";
import { definePluginSettings } from "@api/Settings";
import { ChannelStore, SelectedChannelStore, UserStore, WindowStore } from "@api/Stores";
import { t } from "@utils/i18n";
import { openModal } from "@utils/modal";
import { channelName, formatDate, isBlocked, jumpTo, type MessagePlace } from "@utils/places";
import definePlugin, { OptionType } from "@utils/types";

import { findWords, type Hit, parseWords } from "./match";
import { type Search, searchEverywhere } from "./search";

const STORE_KEY = "WordAlerts_v1";
const MAX_ALERTS = 300;
const PAGE = 25;

interface Alert extends MessagePlace {
    authorId: string;
    authorName: string;
    content: string;
    hits: Hit[];
    time: number;
    edited: boolean;
}

const settings = definePluginSettings({
    words: {
        type: OptionType.STRING,
        description: "Words or phrases to watch, separated by commas",
        default: "",
        multiline: true,
    },
    wholeWord: {
        type: OptionType.BOOLEAN,
        description: "Match whole words only",
        default: true,
    },
    includeBots: {
        type: OptionType.BOOLEAN,
        description: "Alert about messages from bots too",
        default: true,
    },
    popup: {
        type: OptionType.BOOLEAN,
        description: "Show a notification for each alert",
        default: true,
    },
});

let alerts: Alert[] = [];
let unseen = 0;
let running = false;
let loaded = false;
let saveTimer: number | undefined;
const alerted = new Set<string>();

let modal: Equicord.CustomModalHandle | undefined;
let view: "alerts" | "past" = "alerts";
let page = 0;
let newWord = "";
let wordInput = 0; // a new id gives an empty input
let query = "";
let includeDms = true;
let search: Search | undefined;
let shown: MessagePlace[] = [];

const watched = () => parseWords(settings.store.words);

const nameOf = (author: Record<string, any>, member?: Record<string, any>) =>
    String(member?.nick || author.global_name || author.username || t("Unknown"));

const save = () => DataStore.set(STORE_KEY, { alerts, unseen });

function saveSoon() {
    saveTimer ??= setTimeout(() => {
        saveTimer = undefined;
        void save();
    }, 3000);
}

function check(message: Record<string, any>, edited: boolean) {
    const { author, content, id, channel_id: channelId } = message ?? {};
    if (!running || !author || !content || !id || alerted.has(id)) return;
    if (author.id === UserStore.getCurrentUser()?.id || author.bot && !settings.store.includeBots) return;

    // Blocked people and muted places are left in on purpose.
    const hits = findWords(content, watched(), settings.store.wholeWord);
    if (!hits.length) return;

    alerted.add(id);
    const alert: Alert = {
        id, channelId, content, hits, edited,
        guildId: message.guild_id ?? ChannelStore.getChannel(channelId)?.guild_id ?? null,
        authorId: author.id,
        authorName: nameOf(author, message.member),
        time: Date.now(),
    };
    alerts.unshift(alert);
    if (alerts.length > MAX_ALERTS) alerts.length = MAX_ALERTS;
    if (!modal || view !== "alerts") unseen++;
    saveSoon();
    redraw();

    if (!settings.store.popup || SelectedChannelStore.getChannelId() === channelId && WindowStore.isFocused()) return;
    showNotification({
        title: `«${wordsOf(hits)}» · ${alert.authorName}${isBlocked(author.id) ? ` (${t("blocked")})` : ""}`,
        body: `${channelName(channelId, alert.guildId)}: ${content.slice(0, 180)}`,
        icon: author.avatar ? `https://cdn.discordapp.com/avatars/${author.id}/${author.avatar}.png?size=64` : undefined,
        onClick: () => jumpTo(alert),
    });
}

const wordsOf = (hits: Hit[]) => [...new Set(hits.map(hit => hit.word))].join(", ");

/** The part of a long message around the first match. */
function excerpt(content: string, start: number): string {
    const from = content.length > 400 ? Math.max(0, start - 150) : 0;
    const part = content.slice(from, from + 400);
    return `${from ? "…" : ""}${part}${from + 400 < content.length ? "…" : ""}`;
}

const muted = (text: string, size = 13): Equicord.UiNode => ({ type: "text", text, size, color: "muted" });

interface Row extends MessagePlace { userId: string; name: string; content: string; time: number; edited?: boolean; }

function messageRow(row: Row, index: number, hits: Hit[]): Equicord.UiNode {
    const badges = [
        { type: "badge" as const, text: wordsOf(hits), bg: "brand" },
        ...isBlocked(row.userId) ? [{ type: "badge" as const, text: t("blocked"), color: "danger" }] : [],
        ...row.edited ? [{ type: "badge" as const, text: t("edited") }] : [],
    ].filter(badge => badge.text);
    return {
        type: "row", gap: 12, align: "start", padding: 8, radius: 8, hover: true,
        children: [
            { type: "avatar", userId: row.userId, name: row.name, size: 32 },
            {
                type: "stack", gap: 3, flexGrow: 1,
                children: [
                    { type: "row", gap: 8, wrap: true, children: [{ type: "text", text: row.name, weight: 600 }, ...badges, muted(formatDate(row.time), 12)] },
                    muted(channelName(row.channelId, row.guildId), 12),
                    { type: "markdown", text: excerpt(row.content, hits[0]?.start ?? 0) },
                ],
            },
            { type: "button", id: `go-${index}`, label: "Go", variant: "secondary", size: "small", action: `go:${index}` },
        ],
    };
}

function results(): Equicord.UiNode[] {
    const past = view === "past";
    const all: (Row & { hits: Hit[]; })[] = [];
    if (past) {
        for (const found of search?.results ?? []) {
            all.push({ ...found, userId: String(found.author.id), name: nameOf(found.author), hits: [] });
        }
    } else {
        for (const alert of alerts) all.push({ ...alert, userId: alert.authorId, name: alert.authorName });
    }
    if (!all.length) {
        if (past && !search?.finished) return [];
        return [muted(t(past ? "Nobody wrote that in the places you can read." : "Nobody has written your words yet."))];
    }

    page = Math.min(page, Math.ceil(all.length / PAGE) - 1);
    const rows = all.slice(page * PAGE, (page + 1) * PAGE);
    shown = rows;
    const nodes: Equicord.UiNode[] = [{
        type: "scroll", id: `list-${view}`, height: 320, gap: 4,
        children: rows.map((row, index) => messageRow(row, index, past ? findWords(row.content, [search!.query], false) : row.hits)),
    }];
    if (all.length > PAGE) {
        nodes.push({
            type: "row", justify: "center", gap: 12,
            children: [
                { type: "button", id: "previous", label: "Previous", variant: "secondary", size: "small", disabled: page === 0, action: "previous" },
                muted(t("Page {} of {}", page + 1, Math.ceil(all.length / PAGE))),
                { type: "button", id: "next", label: "Next", variant: "secondary", size: "small", disabled: (page + 1) * PAGE >= all.length, action: "next" },
            ],
        });
    }
    return nodes;
}

function searchStatus({ finished, done, total, place, results, more, query }: Search): string {
    if (!finished) return t("Searching «{}»: {} of {} · {}", query, done, total, place);
    const count = t("Messages with «{}»: {}", query, results.length);
    return more ? `${count} ${t("(and {} more that were not loaded)", more)}` : count;
}

function body(): Equicord.UiNode {
    const words = watched();
    const children: Equicord.UiNode[] = [
        muted(t("Watches your servers, direct messages and groups, muted places and blocked people too. Click a word to see who wrote it before.")),
        {
            type: "row", gap: 8,
            children: [
                { type: "input", id: `word-${wordInput}`, value: newWord, placeholder: "New word or phrase", action: "word" },
                { type: "button", id: "add", label: "Watch", action: "add" },
            ],
        },
        words.length
            ? {
                type: "row", gap: 6, wrap: true,
                children: words.map((word, index) => ({
                    type: "row", gap: 6, border: true, radius: 12, paddingX: 8, paddingY: 3,
                    children: [
                        { type: "row", radius: 6, action: `find:${index}`, children: [{ type: "text", text: word, size: 13 }] },
                        { type: "row", radius: 6, paddingX: 4, action: `remove:${index}`, children: [muted("×", 14)] },
                    ],
                })),
            }
            : muted(t("You are not watching any word yet.")),
        {
            type: "tabs", active: view, action: "view",
            items: [
                { id: "alerts", label: alerts.length ? `${t("Alerts")} (${alerts.length})` : t("Alerts") },
                { id: "past", label: t("Past messages") },
            ],
        },
    ];

    if (view === "past") {
        const busy = search && !search.finished;
        children.push(
            {
                type: "row", gap: 8,
                children: [
                    { type: "input", id: "query", value: query, placeholder: "Who wrote…? (word or phrase)", action: "query" },
                    busy
                        ? { type: "button", id: "stop", label: "Stop", variant: "danger", action: "stop" }
                        : { type: "button", id: "search", label: "Search", action: "search" },
                ],
            },
            { type: "checkbox", label: t("Search direct messages and groups too (takes longer)"), value: includeDms, action: "dms" },
        );
        if (search) children.push(muted(searchStatus(search)));
    }
    children.push(...results());
    return { type: "stack", gap: 12, children };
}

const footer = (): Equicord.CustomModalFooterButton[] => [
    ...view === "alerts" && alerts.length ? [{ id: "clear", label: "Clear alerts", variant: "danger_secondary" as const, action: "clear" }] : [],
    { id: "close", label: "Close", variant: "secondary", action: "__eq_close__" },
];

function redraw() {
    modal?.update({ body: body(), footer: footer() });
}

function startSearch(text: string) {
    query = text.trim();
    if (!query) return;
    if (search) search.cancelled = true;
    const current: Search = { query, cancelled: false, finished: false, done: 0, total: 0, place: "", results: [], more: 0 };
    search = current;
    page = 0;
    void searchEverywhere(current, includeDms, () => {
        if (search === current && view === "past") redraw();
    });
}

function showAlerts() {
    view = "alerts";
    page = 0;
    if (unseen) {
        unseen = 0;
        saveSoon();
    }
}

function onAction(action: string, value = "") {
    const [name, argument] = action.split(":");
    if (name === "word") return void (newWord = value);
    if (name === "query") return void (query = value);
    if (name === "go") {
        const target = shown[Number(argument)];
        if (!target) return;
        closeWindow();
        return jumpTo(target);
    }

    if (name === "add") {
        settings.store.words = parseWords([...watched(), newWord].join(",")).join(", ");
        newWord = "";
        wordInput++;
    } else if (name === "remove") {
        settings.store.words = watched().filter((_, index) => index !== Number(argument)).join(", ");
    } else if (name === "find") {
        view = "past";
        startSearch(watched()[Number(argument)] ?? "");
    } else if (name === "view") {
        if (argument === "alerts") showAlerts();
        else {
            view = "past";
            page = 0;
        }
    } else if (name === "search") {
        startSearch(query);
    } else if (name === "stop" && search) {
        search.cancelled = search.finished = true;
    } else if (name === "dms") {
        includeDms = !includeDms;
    } else if (name === "previous") {
        page = Math.max(0, page - 1);
    } else if (name === "next") {
        page++;
    } else if (name === "clear") {
        alerts = [];
        saveSoon();
    }
    redraw();
}

function closeWindow() {
    modal?.close();
    modal = undefined;
}

function openWindow() {
    closeWindow();
    showAlerts();
    const opened = openModal({
        title: t("Word alerts"),
        size: "lg",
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
    name: "WordAlerts",
    description: "Alerts you when someone writes the words you choose, and finds who wrote them before.",
    authors: [{ name: "ccrccne" }],
    tags: ["Chat", "Notifications"],
    settings,

    toolboxActions: { "Word alerts": openWindow },

    headerBarButton: {
        location: "friends",
        icon: "icons/Bell.svg",
        render: () => ({
            icon: "icons/Bell.svg",
            tooltip: unseen ? `${t("Word alerts")} (${unseen})` : t("Word alerts"),
            active: unseen > 0,
            color: unseen ? "brand" : "default",
            onClick: openWindow,
        }),
    },

    async start() {
        running = true;
        const saved = await DataStore.get<{ alerts?: Alert[]; unseen?: number; }>(STORE_KEY);
        if (!running) return;
        // Alerts that came while the file was read stay first.
        alerts = [...alerts, ...(saved?.alerts ?? []).filter(alert => !alerted.has(alert.id))].slice(0, MAX_ALERTS);
        unseen += saved?.unseen ?? 0;
        for (const { id } of alerts) alerted.add(id);
        loaded = true;
    },

    stop() {
        running = false;
        if (search) search.cancelled = true;
        search = undefined;
        closeWindow();
        clearTimeout(saveTimer);
        saveTimer = undefined;
        // Before the file is read, saving would empty it.
        if (loaded) void save();
        loaded = false;
        alerts = [];
        unseen = 0;
        alerted.clear();
    },

    gateway: {
        MESSAGE_CREATE: (message: Record<string, any>) => check(message, false),
        MESSAGE_UPDATE: (message: Record<string, any>) => check(message, true),
    },
});
