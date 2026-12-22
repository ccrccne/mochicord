/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./styles.css";

import * as DataStore from "@api/DataStore";
import { showNotification } from "@api/Notifications";
import ErrorBoundary from "@components/ErrorBoundary";
import { openUserProfile } from "@utils/discord";
import definePlugin from "@utils/types";
import {
    ChannelStore, FluxDispatcher, GuildMemberStore, GuildStore, NavigationRouter, SelectedChannelStore, SoundboardStore,
    useEffect, useReducer, useState, UserStore, VoiceStateStore
} from "@webpack/common";

import { pick, tr } from "../../mochicord/i18n";
import { duration, Ev, key, summarize, Tracker, VS, Who } from "./tracker";

const STORE_KEY = "CallLog_v1";
// Va aparte porque cambia cada minuto y el registro entero puede pesar varios MB.
const ALIVE_KEY = "CallLog_alive";
const TAB_ID = "VC_CALL_LOG";

const tracker = new Tracker();
const states = new Map<string, VS>();       // estado de voz conocido de cada persona (servidor:persona)
let guilds: string[] | null = null;         // servidores que se anotan (null = aún no elegido)
let notify = false;
let lastAlive: number | null = null;
let unseen = 0;
let ready = false;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let aliveTimer: ReturnType<typeof setInterval> | undefined;

const listeners = new Set<() => void>();
const emit = () => listeners.forEach(f => f());

function save(now = false) {
    const write = () => {
        clearTimeout(saveTimer);
        saveTimer = undefined;
        DataStore.set(STORE_KEY, { events: tracker.events, open: tracker.open, guilds, notify, lastAlive, unseen });
    };
    if (now) write();
    else saveTimer ??= setTimeout(write, 5000);
}

function useLog() {
    const [, force] = useReducer((x: number) => x + 1, 0);
    useEffect(() => {
        listeners.add(force);
        return () => void listeners.delete(force);
    }, []);
}

// ---------- Datos de Discord ----------

const myId = () => UserStore.getCurrentUser()?.id;

function who(g: string, u: string): Who {
    const user = UserStore.getUser(u) as any;
    return {
        n: GuildMemberStore.getNick(g, u) ?? user?.globalName ?? user?.username ?? pick("Alguien", "Someone"),
        a: user?.getAvatarURL?.(g, 64) ?? "https://cdn.discordapp.com/embed/avatars/0.png"
    };
}

const watched = (g: string | null | undefined): g is string => !!g && !!guilds?.includes(g);

function toVS(s: any): VS {
    return {
        c: s.channelId,
        mute: !!s.mute, deaf: !!s.deaf,
        selfMute: !!s.selfMute, selfDeaf: !!s.selfDeaf,
        selfVideo: !!s.selfVideo, selfStream: !!s.selfStream
    };
}

// Quién está en llamada ahora mismo en los servidores anotados.
function currentCalls() {
    const now = new Map<string, { g: string; u: string; c: string; who: Who; vs: VS; }>();
    const all = VoiceStateStore.getAllVoiceStates() ?? {};
    for (const [g, users] of Object.entries(all)) {
        if (!watched(g)) continue;
        for (const [u, s] of Object.entries(users as Record<string, any>)) {
            if (!s?.channelId) continue;
            now.set(key(g, u), { g, u, c: s.channelId, who: who(g, u), vs: toVS(s) });
        }
    }
    return now;
}

function ownedGuilds() {
    const me = myId();
    return Object.values(GuildStore.getGuilds()).filter((g: any) => g.ownerId === me).map((g: any) => g.id as string);
}

function sync() {
    const now = currentCalls();
    states.clear();
    for (const [k, s] of now) states.set(k, s.vs);
    tracker.reconcile(now, guilds ?? [], lastAlive, Date.now());
    lastAlive = Date.now();
    save();
    emit();
}

function setGuilds(next: string[]) {
    const added = next.filter(g => !guilds?.includes(g));
    guilds = next;
    // los servidores quitados dejan de contar; a los nuevos se les anota quién ya está en llamada
    for (const k of Object.keys(tracker.open)) if (!watched(k.split(":")[0])) delete tracker.open[k];
    const now = currentCalls();
    for (const [k, s] of now) {
        states.set(k, s.vs);
        if (added.includes(s.g) && !tracker.open[k]) {
            tracker.open[k] = { c: s.c, t: Date.now(), approx: true };
            tracker.push({ t: Date.now(), k: "present", g: s.g, u: s.u, n: s.who.n, a: s.who.a, c: s.c, approx: true });
        }
    }
    save();
    emit();
}

function channelName(c?: string) {
    return c ? ChannelStore.getChannel(c)?.name ?? pick("canal borrado", "deleted channel") : "?";
}

function soundInfo(soundId: string) {
    const store = SoundboardStore as any;
    let s = store?.getSoundById?.(soundId);
    if (!s) {
        for (const list of store?.getSounds?.()?.values?.() ?? []) {
            s = list.find((x: any) => x.soundId === soundId);
            if (s) break;
        }
    }
    return s ? { name: s.name as string, emoji: s.emojiName ?? undefined } : { name: "sonido de otro servidor" };
}

// ---------- Textos ----------

const FLAG_TEXT: Record<string, string> = {
    "mute+": "🎙️ se silenció el micrófono",
    "mute-": "🎙️ activó su micrófono",
    "deaf+": "🔇 se ensordeció (no escucha)",
    "deaf-": "🔈 dejó de estar ensordecido",
    "stream+": "🖥️ empezó a transmitir su pantalla",
    "stream-": "🖥️ dejó de transmitir",
    "video+": "📷 prendió la cámara",
    "video-": "📷 apagó la cámara",
    "smute+": "🛡️ un moderador lo silenció",
    "smute-": "🛡️ un moderador le quitó el silencio",
    "sdeaf+": "🛡️ un moderador lo ensordeció",
    "sdeaf-": "🛡️ un moderador le quitó el ensordecido",
};

const hour = (t: number) => new Date(t).toLocaleTimeString(pick("es", "en"), { hour: "2-digit", minute: "2-digit" });
const hourSec = (t: number) => new Date(t).toLocaleTimeString(pick("es", "en"), { hour: "2-digit", minute: "2-digit", second: "2-digit" });

function dayLabel(t: number) {
    const d = new Date(t), today = new Date();
    const yesterday = new Date(); yesterday.setDate(today.getDate() - 1);
    if (d.toDateString() === today.toDateString()) return pick("Hoy", "Today");
    if (d.toDateString() === yesterday.toDateString()) return pick("Ayer", "Yesterday");
    return d.toLocaleDateString(pick("es", "en"), { weekday: "long", day: "numeric", month: "long" });
}

function notifyJoin(e: Ev) {
    if (!notify || e.u === myId()) return;
    const mine = SelectedChannelStore.getVoiceChannelId();
    if (e.k === "join" && mine === e.c) return;
    if (e.k !== "join" && e.k !== "move") return;
    const where = e.k === "move" ? e.c2 : e.c;
    showNotification({
        title: `${e.n} ${pick("entró a una llamada", "joined a call")}`,
        body: `🔊 ${channelName(where)} · ${GuildStore.getGuild(e.g)?.name ?? ""}`,
        icon: e.a,
        onClick: () => openTab()
    });
}

let openTab = () => { };

// ---------- Pestaña ----------

function Avatar({ e }: { e: { u?: string; a?: string; }; }) {
    return <img className="vc-calllog-avatar" src={e.a || "https://cdn.discordapp.com/embed/avatars/0.png"} alt=""
        onClick={() => e.u && openUserProfile(e.u).catch(() => { })} />;
}

function Name({ e }: { e: { u?: string; n?: string; }; }) {
    return <span className="vc-calllog-name" onClick={() => e.u && openUserProfile(e.u).catch(() => { })}>
        {e.n ?? pick("Alguien", "Someone")}{e.u === myId() ? pick(" (tú)", " (you)") : ""}
    </span>;
}

const Ch = ({ c }: { c?: string; }) => <span className="vc-calllog-channel">🔊 {channelName(c)}</span>;

function play(id: string) {
    const audio = new Audio(`https://cdn.discordapp.com/soundboard-sounds/${id}`);
    audio.volume = 0.6;
    audio.play().catch(() => { });
}

function EventText({ e }: { e: Ev; }) {
    switch (e.k) {
        case "join":
            return <>{pick("entró a ", "joined ")}<Ch c={e.c} /></>;
        case "present":
            return <>{pick("ya estaba en ", "was already in ")}<Ch c={e.c} />{pick(" al abrir Discord", " when Discord opened")}</>;
        case "leave":
            return <>{pick("salió de ", "left ")}<Ch c={e.c} />
                {e.dur != null && <span className="vc-calllog-dur">{pick(" · estuvo ", " · stayed ")}{e.approx ? "~" : ""}{duration(e.dur)}
                    {e.from != null && ` (${hour(e.from)} – ${hour(e.t)})`}</span>}
                {e.dur != null && e.dur < 15_000 && !e.approx && <span className="vc-calllog-quick">visita rápida</span>}
            </>;
        case "move":
            return <>{pick("se cambió de ", "moved from ")}<Ch c={e.c} />{pick(" a ", " to ")}<Ch c={e.c2} />
                {e.dur != null && <span className="vc-calllog-dur">{pick(" · estuvo ", " · stayed ")}{e.approx ? "~" : ""}{duration(e.dur)}{pick(" en el primero", " in the first one")}</span>}</>;
        case "flags":
            return <>{e.flags!.map(f => tr(FLAG_TEXT[f] ?? f)).join(" · ")}{pick(" en ", " in ")}<Ch c={e.c} /></>;
        case "sound":
            return <>{pick("usó el sonido ", "used the sound ")}<b>{e.s!.emoji ? `${e.s!.emoji} ` : ""}{e.s!.name}</b>{pick(" en ", " in ")}<Ch c={e.c} />
                <span className="vc-calllog-dur">{pick(" · volumen ", " · volume ")}{Math.round(e.s!.vol * 100)} %</span>
                <button className="vc-calllog-play" onClick={() => play(e.s!.id)}>▶ escuchar</button></>;
        case "emoji":
            return <>{pick("reaccionó con ", "reacted with ")}{e.e!.id
                ? <img className="vc-calllog-emoji" src={`https://cdn.discordapp.com/emojis/${e.e!.id}.webp?size=32`} alt={e.e!.name} />
                : e.e!.name}{pick(" en ", " in ")}<Ch c={e.c} /></>;
        default:
            return null;
    }
}

const ICON: Record<string, string> = { join: "🟢", present: "🟢", leave: "🔴", move: "🔀", flags: "⚙️", sound: "🔊", emoji: "✨" };

function Row({ e }: { e: Ev; }) {
    if (e.k === "gap") {
        return <div className="vc-calllog-gap">
            {pick("💤 Discord estuvo cerrado de ", "💤 Discord was closed from ")}{dayLabel(e.from!) === dayLabel(e.t) ? hour(e.from!) : `${dayLabel(e.from!).toLowerCase()} ${hour(e.from!)}`}{pick(" a ", " to ")}{hour(e.t)}.{" "}
            {pick("Lo que pasó en ese rato no se pudo anotar.", "What happened then could not be noted.")}
        </div>;
    }
    return (
        <div className={`vc-calllog-row vc-calllog-${e.k}`}>
            <span className="vc-calllog-icon">{ICON[e.k]}</span>
            <Avatar e={e} />
            <div className="vc-calllog-text"><Name e={e} /> <EventText e={e} /></div>
            <span className="vc-calllog-time" title={new Date(e.t).toLocaleString(pick("es", "en"))}>{e.approx && e.k !== "leave" ? "~" : ""}{hourSec(e.t)}</span>
        </div>
    );
}

function LiveNow() {
    const now = currentCalls();
    const byChannel = new Map<string, { g: string; list: string[]; }>();
    for (const [k, s] of now) {
        if (!byChannel.has(s.c)) byChannel.set(s.c, { g: s.g, list: [] });
        byChannel.get(s.c)!.list.push(k);
    }
    if (!byChannel.size) return <div className="vc-calllog-box"><b>Ahora</b> · nadie está en llamada</div>;
    return (
        <div className="vc-calllog-box">
            <b>Ahora en llamada</b>
            {[...byChannel].map(([c, { g, list }]) => (
                <div key={c} className="vc-calllog-live">
                    <Ch c={c} /> <span className="vc-calllog-muted">{GuildStore.getGuild(g)?.name}</span>
                    {list.map(k => {
                        const s = now.get(k)!;
                        const o = tracker.open[k];
                        return <div key={k} className="vc-calllog-live-person">
                            <Avatar e={{ u: s.u, a: s.who.a }} /><Name e={{ u: s.u, n: s.who.n }} />
                            {o && <span className="vc-calllog-dur">{pick("desde ", "since ")}{hour(o.t)} · {o.approx ? "~" : ""}{duration(Date.now() - o.t)}</span>}
                            {s.vs.selfStream && <span title="Transmitiendo">🖥️</span>}
                            {s.vs.selfVideo && <span title="Cámara">📷</span>}
                            {(s.vs.selfMute || s.vs.mute) && <span title="Silenciado">🎙️</span>}
                            {(s.vs.selfDeaf || s.vs.deaf) && <span title="Ensordecido">🔇</span>}
                        </div>;
                    })}
                </div>
            ))}
        </div>
    );
}

type Range = "today" | "yesterday" | "week" | "all";
const RANGES: [Range, string][] = [["today", "Hoy"], ["yesterday", "Ayer"], ["week", "7 días"], ["all", "Todo"]];

function rangeOf(r: Range): [number, number] {
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const s = start.getTime(), day = 86400_000;
    switch (r) {
        case "today": return [s, Infinity];
        case "yesterday": return [s - day, s];
        case "week": return [s - 6 * day, Infinity];
        default: return [0, Infinity];
    }
}

function GuildPicker() {
    const all = Object.values(GuildStore.getGuilds()) as any[];
    const list = guilds ?? [];
    return (
        <div className="vc-calllog-guilds">
            {list.map(g => {
                const guild = GuildStore.getGuild(g) as any;
                return <span key={g} className="vc-calllog-chip">
                    {guild?.getIconURL?.(32) && <img src={guild.getIconURL(32)} alt="" />}
                    {guild?.name ?? g}
                    <button aria-label="Quitar" onClick={() => setGuilds(list.filter(x => x !== g))}>×</button>
                </span>;
            })}
            <select className="vc-calllog-select" value="" onChange={e => e.currentTarget.value && setGuilds([...list, e.currentTarget.value])}>
                <option value="">+ Añadir servidor</option>
                {all.filter(g => !list.includes(g.id)).sort((a, b) => a.name.localeCompare(b.name))
                    .map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
        </div>
    );
}

function CallTab() {
    useLog();
    const [range, setRange] = useState<Range>("today");
    const [person, setPerson] = useState("");
    const [, tick] = useReducer((x: number) => x + 1, 0);

    useEffect(() => {
        if (unseen) { unseen = 0; save(); emit(); }
        const id = setInterval(tick, 30_000);
        return () => clearInterval(id);
    }, []);

    const [from, to] = rangeOf(range);
    const set = new Set(guilds ?? []);
    const q = person.trim().toLowerCase();
    const shown = tracker.events.filter(e => set.has(e.g) && e.t >= from && e.t < to
        && (!q || e.k === "gap" || (e.n ?? "").toLowerCase().includes(q))).reverse();
    const people = summarize(tracker.events, tracker.open, set, from, to, Date.now())
        .filter(p => !q || p.n.toLowerCase().includes(q));

    let lastDay = "";

    return (
        <div className="vc-calllog-page">
            <h2 className="vc-calllog-title">Registro de llamadas</h2>
            <p className="vc-calllog-sub">Quién entra y sale de las llamadas de tus servidores, cuánto tiempo estuvo y qué hizo dentro.</p>

            <GuildPicker />
            <label className="vc-calllog-check">
                <input type="checkbox" checked={notify} onChange={e => { notify = e.currentTarget.checked; save(); emit(); }} />
                Avisarme cuando alguien entre a una llamada
            </label>

            <LiveNow />

            <div className="vc-calllog-bar">
                {RANGES.map(([r, label]) =>
                    <button key={r} className={range === r ? "vc-calllog-on" : ""} onClick={() => setRange(r)}>{label}</button>)}
                <input className="vc-calllog-input" placeholder="Buscar persona…" value={person} onChange={e => setPerson(e.currentTarget.value)} />
            </div>

            {people.length > 0 && (
                <div className="vc-calllog-box">
                    <b>Tiempo en llamada</b>
                    {people.map(p => (
                        <div key={p.u} className="vc-calllog-person">
                            <Avatar e={p} /><Name e={p} />
                            {p.inCall && <span className="vc-calllog-incall">en llamada</span>}
                            <span className="vc-calllog-dur">
                                {p.approx ? "~" : ""}{duration(p.ms)} · {p.visits} {p.visits === 1 ? pick("vez", "time") : pick("veces", "times")}
                                {p.sounds > 0 && ` · ${p.sounds} ${p.sounds === 1 ? pick("sonido", "sound") : pick("sonidos", "sounds")}`}
                            </span>
                        </div>
                    ))}
                </div>
            )}

            <div className="vc-calllog-list">
                {shown.length === 0 && <div className="vc-calllog-empty">{range === "all" ? pick("No hay nada anotado todavía.", "Nothing noted yet.") : pick("No hay nada anotado en estos días.", "Nothing noted on these days.")}</div>}
                {shown.map((e, i) => {
                    const d = dayLabel(e.t);
                    const header = d !== lastDay;
                    lastDay = d;
                    return <div key={`${e.t}-${i}`}>
                        {header && range !== "today" && range !== "yesterday" && <div className="vc-calllog-day">{d}</div>}
                        <Row e={e} />
                    </div>;
                })}
            </div>

            {tracker.events.length > 0 && (
                <button className="vc-calllog-clear" onClick={() => {
                    if (!confirm(pick("¿Borrar todo el registro de llamadas?", "Delete the whole call log?"))) return;
                    tracker.events = [];
                    sync();
                }}>Vaciar registro</button>
            )}
        </div>
    );
}

function TabLabel() {
    useLog();
    return (
        <span className="vc-calllog-tablabel">
            Llamadas
            {unseen > 0 && <span className="vc-calllog-tabbadge">{unseen > 99 ? "99+" : unseen}</span>}
        </span>
    );
}

// ---------- Plugin ----------

let loaded = false;

function begin() {
    if (!loaded || !UserStore.getCurrentUser()) return;
    if (guilds === null) guilds = ownedGuilds();
    ready = true;
    sync();
    // cada minuto anota que Discord sigue abierto, para saber cuánto tiempo estuvo cerrado
    clearInterval(aliveTimer);
    aliveTimer = setInterval(() => { lastAlive = Date.now(); DataStore.set(ALIVE_KEY, lastAlive); }, 60_000);
}

function added(evs: Ev[]) {
    if (!evs.length) return;
    for (const e of evs) {
        if (e.u !== myId() && (e.k === "join" || e.k === "move" || e.k === "sound")) unseen++;
        notifyJoin(e);
    }
    save();
    emit();
}

export default definePlugin({
    name: "CallLog",
    description: "Anota quién entra y sale de las llamadas de tus servidores aunque tú no estés, cuánto tiempo estuvo, si transmitió, prendió cámara o se silenció, y los sonidos del panel. Pestaña «Llamadas» en Amigos.",
    authors: [{ name: "cancercocaine", id: 1425095870399123662n }],

    patches: [
        {
            // Página de Amigos: pestaña "Llamadas" antes de "Añadir amigo" y su contenido.
            find: "#{intl::FRIENDS_SECTION_ONLINE}),className:",
            replacement: [
                {
                    match: /className:(\i\.\i)\}(?=,\{id:\i\.\i\.ADD_FRIEND,show:!0)/,
                    replace: `$&,{id:"${TAB_ID}",show:!0,content:$self.renderTabLabel(),ariaLabel:$self.tabName(),announceName:$self.tabName(),className:$1}`
                },
                {
                    match: /(\i)===\i\.\i\.ADD_FRIEND\?(?=\(0,\i\.jsx\)\(\i,\{\}\):\(0,\i\.jsx\)\(\i,\{titleId:)/,
                    replace: `$1==="${TAB_ID}"?$self.renderTab():$&`
                }
            ]
        }
    ],

    tabName: () => pick("Llamadas", "Calls"),
    renderTab: () => <ErrorBoundary><CallTab /></ErrorBoundary>,
    renderTabLabel: () => <ErrorBoundary noop><TabLabel /></ErrorBoundary>,

    flux: {
        VOICE_STATE_UPDATES({ voiceStates }: { voiceStates: any[]; }) {
            if (!ready) return;
            const t = Date.now();
            const evs: Ev[] = [];
            for (const s of voiceStates ?? []) {
                const g = s.guildId ?? ChannelStore.getChannel(s.channelId ?? s.oldChannelId)?.guild_id;
                if (!watched(g) || !s.userId) continue;
                const k = key(g, s.userId);
                const prev = states.get(k);
                const next = s.channelId ? toVS(s) : undefined;
                if (next) states.set(k, next); else states.delete(k);
                evs.push(...tracker.update(g, s.userId, prev, next, t, who(g, s.userId)));
            }
            added(evs);
        },

        // Discord solo manda esto a quien está dentro de esa llamada.
        VOICE_CHANNEL_EFFECT_SEND({ channelId, userId, emoji, soundId, soundVolume }: any) {
            if (!ready) return;
            const g = ChannelStore.getChannel(channelId)?.guild_id;
            if (!watched(g) || !userId) return;
            const w = who(g, userId);
            const base = { t: Date.now(), g, u: userId, n: w.n, a: w.a, c: channelId };
            if (soundId) {
                const info = soundInfo(String(soundId));
                added([tracker.push({ ...base, k: "sound", s: { id: String(soundId), ...info, vol: soundVolume ?? 1 } })]);
            } else if (emoji) {
                added([tracker.push({ ...base, k: "emoji", e: { name: emoji.name, id: emoji.id ?? undefined } })]);
            }
        },

        // Al conectarse (o reconectarse), Discord manda de nuevo quién está en llamada.
        CONNECTION_OPEN() {
            if (!loaded) return;
            setTimeout(begin, 1000);
        }
    },

    async start() {
        const saved = await DataStore.get(STORE_KEY);
        tracker.events = saved?.events ?? [];
        tracker.open = saved?.open ?? {};
        guilds = saved?.guilds ?? null;
        notify = saved?.notify ?? false;
        lastAlive = Math.max(saved?.lastAlive ?? 0, (await DataStore.get<number>(ALIVE_KEY)) ?? 0) || null;
        unseen = saved?.unseen ?? 0;
        tracker.prune(Date.now());
        loaded = true;
        openTab = () => {
            NavigationRouter.transitionTo("/channels/@me");
            FluxDispatcher.dispatch({ type: "FRIENDS_SET_SECTION", section: TAB_ID } as any);
        };
        // si Discord ya terminó de cargar, se empieza ya; si no, al llegar CONNECTION_OPEN
        if (UserStore.getCurrentUser()) begin();
    },

    stop() {
        ready = false;
        loaded = false;
        clearInterval(aliveTimer);
        lastAlive = Date.now();
        save(true);
        states.clear();
    }
});
