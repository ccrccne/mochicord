/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";
import { showNotification } from "@api/Notifications";
import { RestAPI } from "@api/RestAPI";
import { ChannelStore, GuildStore, UserStore, VoiceStateStore } from "@api/Stores";
import { playAudio } from "@api/AudioPlayer";
import { findChannel } from "@utils/channels";
import { t } from "@utils/i18n";
import { log } from "@utils/Logger";
import { confirmAction, openModal } from "@utils/modal";
import { avatarUrl, nameIn } from "@utils/people";
import definePlugin from "@utils/types";

import { duration, type Ev, key, summarize, Tracker, type VS, type Who } from "./tracker";

const STORE_KEY = "CallLog_v1";
// Kept apart because it changes every minute, and the whole log can weigh several MB.
const ALIVE_KEY = "CallLog_alive";
const PAGE = 60;
const DAY = 86_400_000;

type Range = "today" | "yesterday" | "week" | "all";
const RANGES: [Range, string][] = [["today", "Today"], ["yesterday", "Yesterday"], ["week", "7 days"], ["all", "Everything"]];

interface Call { g: string; u: string; c: string; who: Who; vs: VS; }

const tracker = new Tracker();
const states = new Map<string, VS>();
const sounds = new Map<string, Promise<Map<string, { name: string; emoji?: string; }>>>();
let guilds: string[] | null = null; // null until your servers are known
let picked = false; // you added or removed a server yourself
let notify = false;
let lastAlive: number | null = null;
let unseen = 0;
let loaded = false;
let ready = false;
let saveTimer: number | undefined;
let drawTimer: number | undefined;
let beginTimer: number | undefined;
let aliveTimer: number | undefined;

let modal: Equicord.CustomModalHandle | undefined;
let range: Range = "today";
let person = "";
let page = 0;
let shown: Ev[] = [];

const myId = () => UserStore.getCurrentUser()?.id as string | undefined;
const watched = (guildId: unknown): guildId is string => typeof guildId === "string" && !!guilds?.includes(guildId);

const save = () => DataStore.set(STORE_KEY, { events: tracker.events, open: tracker.open, guilds, picked, notify, lastAlive, unseen });

function changed() {
    saveTimer ??= setTimeout(() => {
        saveTimer = undefined;
        if (loaded) void save();
    }, 5000);
    if (modal) drawTimer ??= setTimeout(draw, 250);
}

const stateOf = (state: Record<string, any>): VS => ({
    c: state.channel_id,
    mute: !!state.mute, deaf: !!state.deaf,
    selfMute: !!state.self_mute, selfDeaf: !!state.self_deaf,
    selfVideo: !!state.self_video, selfStream: !!state.self_stream,
});

const who = (guildId: string, userId: string, nick?: string | null): Who => ({
    n: nick || nameIn(guildId, userId),
    a: avatarUrl(UserStore.getUser(userId) as { id: string; avatar?: string; } | undefined),
});

/** Who is in a call now in the servers that are noted. */
function currentCalls(): Map<string, Call> {
    const now = new Map<string, Call>();
    for (const g of guilds ?? []) {
        for (const state of VoiceStateStore.voiceStates(g)) {
            const u = state.user_id;
            now.set(key(g, u), { g, u, c: state.channel_id, who: who(g, u), vs: stateOf(state) });
        }
    }
    return now;
}

function sync() {
    const now = currentCalls();
    states.clear();
    for (const [id, call] of now) states.set(id, call.vs);
    tracker.reconcile(now, guilds ?? [], lastAlive, Date.now());
    lastAlive = Date.now();
    changed();
}

function begin() {
    if (!loaded || !myId()) return;
    // Discord can send your servers without their owner at first, so an empty list is not kept as your choice.
    if (!picked && !guilds?.length) guilds = GuildStore.getGuilds().filter(guild => guild.owner_id === myId()).map(guild => guild.id);
    ready = true;
    sync();
    // Noted every minute, to know how long Discord was closed.
    clearInterval(aliveTimer);
    aliveTimer = setInterval(() => {
        lastAlive = Date.now();
        void DataStore.set(ALIVE_KEY, lastAlive);
    }, 60_000);
}

function beginSoon() {
    clearTimeout(beginTimer);
    beginTimer = setTimeout(begin, 1500);
}

function setGuilds(next: string[]) {
    const added = next.filter(id => !guilds?.includes(id));
    guilds = next;
    picked = true;
    for (const id of Object.keys(tracker.open)) if (!watched(id.split(":")[0])) delete tracker.open[id];
    for (const [id, call] of currentCalls()) {
        states.set(id, call.vs);
        if (!added.includes(call.g) || tracker.open[id]) continue;
        const time = Date.now();
        tracker.open[id] = { c: call.c, t: time, approx: true };
        tracker.push({ t: time, k: "present", g: call.g, u: call.u, n: call.who.n, a: call.who.a, c: call.c, approx: true });
    }
    changed();
}

function roomName(id: string | undefined): string {
    const channel = findChannel(id, changed);
    return channel?.name || (channel === undefined ? t("a voice channel") : t("deleted channel"));
}

function added(events: Ev[]) {
    if (!events.length) return;
    for (const event of events) {
        if (event.u === myId()) continue;
        if (!modal && (event.k === "join" || event.k === "move" || event.k === "sound")) unseen++;
        if (!notify || event.k !== "join" && event.k !== "move") continue;
        const room = event.k === "move" ? event.c2 : event.c;
        if (VoiceStateStore.getVoiceStateForUser(myId() ?? "")?.channel_id === room) continue;
        showNotification({
            title: t("{} joined a call", event.n ?? t("Someone")),
            body: `${roomName(room)} · ${GuildStore.getGuild(event.g)?.name ?? ""}`,
            icon: event.a,
            onClick: openWindow,
        });
    }
    changed();
}

function soundsOf(guildId: string | undefined) {
    const id = guildId ?? "default";
    let list = sounds.get(id);
    if (!list) {
        list = RestAPI.get(guildId ? `/guilds/${guildId}/soundboard-sounds` : "/soundboard-default-sounds").then(
            ({ body }) => new Map((body?.items ?? body ?? []).map((sound: any) => [String(sound.sound_id), { name: sound.name, emoji: sound.emoji_name ?? undefined }])),
            error => {
                log.warn("The sounds could not be read:", error);
                sounds.delete(id);
                return new Map();
            },
        );
        sounds.set(id, list);
    }
    return list;
}

async function sound(event: Omit<Ev, "k">, id: string, volume: number) {
    const info = (await soundsOf(event.g)).get(id) ?? (await soundsOf(undefined)).get(id) ?? { name: t("(from another server)") };
    if (ready) added([tracker.push({ ...event, k: "sound", s: { id, ...info, vol: volume } })]);
}

const FLAGS: Record<string, string> = {
    "mute+": "muted their microphone",
    "mute-": "turned on their microphone",
    "deaf+": "deafened (does not hear)",
    "deaf-": "stopped being deafened",
    "stream+": "started sharing their screen",
    "stream-": "stopped sharing their screen",
    "video+": "turned on the camera",
    "video-": "turned off the camera",
    "smute+": "was muted by a moderator",
    "smute-": "was unmuted by a moderator",
    "sdeaf+": "was deafened by a moderator",
    "sdeaf-": "was undeafened by a moderator",
};

const ICONS: Record<string, [icon: string, color: string]> = {
    join: ["icons/VoiceNormal.svg", "positive"],
    present: ["icons/VoiceNormal.svg", "positive"],
    leave: ["icons/XSmall.svg", "danger"],
    move: ["icons/ArrowsLeftRight.svg", "brand"],
    flags: ["icons/Microphone.svg", "muted"],
    sound: ["icons/Music.svg", "brand"],
    emoji: ["icons/ReactionPlus.svg", "brand"],
};

const two = (value: number) => String(value).padStart(2, "0");
const hour = (time: number) => `${two(new Date(time).getHours())}:${two(new Date(time).getMinutes())}`;

function dayOf(time: number): string {
    const day = new Date(time).toDateString();
    if (day === new Date().toDateString()) return t("Today");
    if (day === new Date(Date.now() - DAY).toDateString()) return t("Yesterday");
    const month = t("Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec").split(" ")[new Date(time).getMonth()];
    return `${new Date(time).getDate()} ${month}`;
}

const lasted = (event: Ev) => `${event.approx ? "~" : ""}${duration(event.dur ?? 0)}`;

function describe(event: Ev): string {
    const room = roomName(event.c);
    switch (event.k) {
        case "join": return t("joined {}", room);
        case "present": return t("was already in {} when Discord opened", room);
        case "leave": return `${t("left {}", room)}${event.dur === undefined ? "" : ` · ${t("stayed {}", lasted(event))} (${hour(event.from ?? event.t)} – ${hour(event.t)})`}`;
        case "move": return `${t("moved from {} to {}", room, roomName(event.c2))}${event.dur === undefined ? "" : ` · ${t("stayed {}", lasted(event))}`}`;
        case "flags": return `${(event.flags ?? []).map(flag => t(FLAGS[flag] ?? flag)).join(" · ")} · ${room}`;
        case "sound": return `${t("used the sound {}", `${event.s?.emoji ? `${event.s.emoji} ` : ""}${event.s?.name}`)} · ${room} · ${Math.round((event.s?.vol ?? 1) * 100)} %`;
        case "emoji": return `${t("reacted with {}", event.e?.name ?? "")} · ${room}`;
        default: return "";
    }
}

const muted = (text: string, size = 12): Equicord.UiNode => ({ type: "text", text, size, color: "muted" });

function eventRow(event: Ev, index: number): Equicord.UiNode {
    if (event.k === "gap") {
        const from = event.from ?? event.t;
        const start = dayOf(from) === dayOf(event.t) ? hour(from) : `${dayOf(from)} ${hour(from)}`;
        return { type: "row", padding: 6, children: [muted(t("Discord was closed from {} to {}. What happened then could not be noted.", start, hour(event.t)))] };
    }
    const [icon, color] = ICONS[event.k];
    const quick = event.k === "leave" && !event.approx && (event.dur ?? Infinity) < 15_000;
    return {
        type: "row", gap: 10, align: "center", padding: 6, radius: 8, hover: true,
        children: [
            { type: "icon", icon, size: 16, color },
            { type: "avatar", userId: event.u, name: event.n, size: 28 },
            {
                type: "stack", gap: 1, flexGrow: 1,
                children: [
                    {
                        type: "row", gap: 8, wrap: true,
                        children: [
                            { type: "text", text: `${event.n ?? t("Someone")}${event.u === myId() ? ` (${t("you")})` : ""}`, weight: 600 },
                            ...quick ? [{ type: "badge" as const, text: t("quick visit"), color: "warn" }] : [],
                        ],
                    },
                    muted(describe(event), 13),
                ],
            },
            ...event.k === "sound" ? [{ type: "button" as const, id: `play-${index}`, label: "Listen", variant: "secondary" as const, size: "small" as const, action: `play:${index}` }] : [],
            muted(`${event.approx && event.k !== "leave" ? "~" : ""}${hour(event.t)}`),
        ],
    };
}

function live(): Equicord.UiNode {
    const rooms = new Map<string, [string, Call][]>();
    for (const entry of currentCalls()) rooms.set(entry[1].c, [...rooms.get(entry[1].c) ?? [], entry]);
    if (!rooms.size) return { type: "card", padding: 10, children: [muted(guilds?.length ? t("Nobody is in a call now.") : t("Add a server to start noting its calls."), 13)] };
    return {
        type: "card", padding: 10, gap: 6,
        children: [...rooms].flatMap(([room, calls]): Equicord.UiNode[] => [
            { type: "text", text: `${roomName(room)} · ${GuildStore.getGuild(calls[0][1].g)?.name ?? ""}`, weight: 600, size: 13 },
            ...calls.map(([id, { u, who, vs }]): Equicord.UiNode => {
                const open = tracker.open[id];
                const doing = [
                    open && t("since {}", hour(open.t)),
                    open && `${open.approx ? "~" : ""}${duration(Date.now() - open.t)}`,
                    vs.selfStream && t("sharing screen"),
                    vs.selfVideo && t("camera"),
                    (vs.selfMute || vs.mute) && t("muted"),
                    (vs.selfDeaf || vs.deaf) && t("deafened"),
                ].filter(Boolean).join(" · ");
                return { type: "row", gap: 8, children: [{ type: "avatar", userId: u, name: who.n, size: 24 }, { type: "text", text: who.n }, muted(doing)] };
            }),
        ]),
    };
}

function limits(): [number, number] {
    const start = new Date().setHours(0, 0, 0, 0);
    if (range === "today") return [start, Infinity];
    if (range === "yesterday") return [start - DAY, start];
    return range === "week" ? [start - 6 * DAY, Infinity] : [0, Infinity];
}

function body(): Equicord.UiNode {
    const chosen = new Set(guilds ?? []);
    const query = person.trim().toLowerCase();
    const matches = (name: string | undefined) => !query || (name ?? "").toLowerCase().includes(query);
    const [from, to] = limits();
    const all = tracker.events.filter(event => chosen.has(event.g) && event.t >= from && event.t < to && (event.k === "gap" || matches(event.n))).reverse();
    const pages = Math.max(1, Math.ceil(all.length / PAGE));
    page = Math.min(page, pages - 1);
    shown = all.slice(page * PAGE, (page + 1) * PAGE);

    const others = GuildStore.getGuilds().filter(guild => !chosen.has(guild.id)).sort((a, b) => String(a.name).localeCompare(String(b.name)));
    const children: Equicord.UiNode[] = [
        muted(t("Who comes in and out of the calls of your servers, how long they stay and what they do inside."), 13),
        {
            type: "row", gap: 6, wrap: true,
            children: [...chosen].map(id => ({
                type: "row", gap: 6, border: true, radius: 12, paddingX: 8, paddingY: 3,
                children: [
                    { type: "text", text: GuildStore.getGuild(id)?.name ?? id, size: 13 },
                    { type: "row", radius: 6, paddingX: 4, action: `unwatch:${id}`, children: [muted("×", 14)] },
                ],
            })),
        },
        {
            type: "select", id: "guild", value: "", action: "watch",
            options: [{ label: t("+ Add a server"), value: "" }, ...others.map(guild => ({ label: String(guild.name), value: guild.id }))],
        },
        { type: "checkbox", label: t("Tell me when someone joins a call"), value: notify, action: "notify" },
        live(),
        { type: "tabs", active: range, action: "range", items: RANGES.map(([id, label]) => ({ id, label: t(label) })) },
        { type: "input", id: "person", value: person, placeholder: "Search a person…", action: "person" },
    ];

    const totals = summarize(tracker.events, tracker.open, chosen, from, to, Date.now()).filter(one => matches(one.n));
    if (totals.length) {
        children.push({
            type: "card", padding: 10, gap: 4,
            children: [
                { type: "text", text: t("Time in calls"), weight: 600, size: 13 },
                ...totals.slice(0, 20).map((one): Equicord.UiNode => ({
                    type: "row", gap: 8,
                    children: [
                        { type: "avatar", userId: one.u, name: one.n, size: 20 },
                        { type: "text", text: one.n },
                        ...one.inCall ? [{ type: "badge" as const, text: t("in a call"), color: "positive" }] : [],
                        muted([`${one.approx ? "~" : ""}${duration(one.ms)}`, t("visits: {}", one.visits), one.sounds ? t("sounds: {}", one.sounds) : ""].filter(Boolean).join(" · ")),
                    ],
                })),
            ],
        });
    }

    let last = "";
    children.push(...shown.length
        ? shown.flatMap((event, index) => {
            const day = dayOf(event.t);
            const heading = day !== last && (range === "week" || range === "all") ? [{ type: "text" as const, text: day, weight: 600, size: 13 }] : [];
            last = day;
            return [...heading, eventRow(event, index)];
        })
        : [muted(t("Nothing has been noted here yet."), 13)]);
    if (pages > 1) {
        children.push({
            type: "row", justify: "center", gap: 12,
            children: [
                { type: "button", id: "previous", label: "Previous", variant: "secondary", size: "small", disabled: page === 0, action: "previous" },
                muted(t("Page {} of {}", page + 1, pages)),
                { type: "button", id: "next", label: "Next", variant: "secondary", size: "small", disabled: page === pages - 1, action: "next" },
            ],
        });
    }
    return { type: "scroll", id: "log", height: 520, gap: 10, children };
}

const footer = (): Equicord.CustomModalFooterButton[] => [
    ...tracker.events.length ? [{ id: "empty", label: "Empty the log", variant: "danger_secondary" as const, action: "empty" }] : [],
    { id: "close", label: "Close", variant: "secondary", action: "__eq_close__" },
];

function draw() {
    clearTimeout(drawTimer);
    drawTimer = undefined;
    modal?.update({ body: body(), footer: footer() });
}

function onAction(action: string, value = "") {
    const at = action.indexOf(":");
    const name = at < 0 ? action : action.slice(0, at);
    const argument = at < 0 ? value : action.slice(at + 1);
    if (name === "play") {
        const id = shown[Number(argument)]?.s?.id;
        if (id) playAudio(`https://cdn.discordapp.com/soundboard-sounds/${id}`, { volume: 60 });
        return;
    }
    if (name === "person") {
        person = value;
        page = 0;
        drawTimer ??= setTimeout(draw, 250);
        return;
    }
    if (name === "empty") {
        confirmAction({
            title: t("Empty the call log?"),
            body: t("Everything noted until now is deleted. This cannot be undone."),
            confirmText: t("Empty the log"),
            onConfirm() {
                tracker.events = [];
                sync();
            },
        });
        return;
    }
    if (name === "watch" && argument) setGuilds([...guilds ?? [], argument]);
    else if (name === "unwatch") setGuilds((guilds ?? []).filter(id => id !== argument));
    else if (name === "notify") {
        notify = !notify;
        changed();
    } else if (name === "range") {
        range = argument as Range;
        page = 0;
    } else if (name === "previous") page--;
    else if (name === "next") page++;
    draw();
}

function openWindow() {
    modal?.close();
    if (unseen) {
        unseen = 0;
        changed();
    }
    page = 0;
    const opened = openModal({
        title: t("Call log"),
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
    name: "CallLog",
    description: "Notes who comes in and out of the calls of your servers even when you are not there, how long they stay, whether they share their screen, turn on the camera or mute, and the soundboard.",
    authors: [{ name: "ccrccne" }],
    tags: ["Voice", "Servers"],

    toolboxActions: { "Call log": openWindow },

    headerBarButton: {
        location: "friends",
        icon: "icons/PaperClock.svg",
        render: () => ({
            icon: "icons/PaperClock.svg",
            tooltip: unseen ? `${t("Calls")} (${unseen})` : t("Calls"),
            active: unseen > 0,
            color: unseen ? "brand" : "default",
            onClick: openWindow,
        }),
    },

    gateway: {
        READY: beginSoon,
        READY_SUPPLEMENTAL: beginSoon,
        VOICE_STATE_UPDATE(state) {
            const guildId = state?.guild_id;
            if (!ready || !watched(guildId) || !state.user_id) return;
            const id = key(guildId, state.user_id);
            const before = states.get(id);
            const next = state.channel_id ? stateOf(state) : undefined;
            if (next) states.set(id, next);
            else states.delete(id);
            added(tracker.update(guildId, state.user_id, before, next, Date.now(), who(guildId, state.user_id, state.member?.nick)));
        },
        // Discord only sends this to who is in that call.
        VOICE_CHANNEL_EFFECT_SEND(effect) {
            const guildId = effect?.guild_id ?? ChannelStore.getChannel(effect?.channel_id)?.guild_id;
            if (!ready || !watched(guildId) || !effect.user_id) return;
            const { n, a } = who(guildId, effect.user_id);
            const event = { t: Date.now(), g: guildId, u: effect.user_id as string, n, a, c: effect.channel_id as string };
            if (effect.sound_id) void sound(event, String(effect.sound_id), effect.sound_volume ?? 1);
            else if (effect.emoji) added([tracker.push({ ...event, k: "emoji", e: { name: effect.emoji.name, id: effect.emoji.id ?? undefined } })]);
        },
    },

    async start() {
        const saved = await DataStore.get<Record<string, any>>(STORE_KEY);
        tracker.events = saved?.events ?? [];
        tracker.open = saved?.open ?? {};
        guilds = saved?.guilds ?? null;
        picked = saved?.picked ?? false;
        notify = saved?.notify ?? false;
        lastAlive = Math.max(saved?.lastAlive ?? 0, await DataStore.get<number>(ALIVE_KEY) ?? 0) || null;
        unseen = saved?.unseen ?? 0;
        tracker.prune(Date.now());
        loaded = true;
        if (myId()) beginSoon();
    },

    stop() {
        modal?.close();
        modal = undefined;
        for (const timer of [saveTimer, drawTimer, beginTimer]) clearTimeout(timer);
        clearInterval(aliveTimer);
        saveTimer = drawTimer = beginTimer = aliveTimer = undefined;
        if (ready) lastAlive = Date.now();
        if (loaded) void save();
        loaded = ready = false;
        states.clear();
        sounds.clear();
    },
});
