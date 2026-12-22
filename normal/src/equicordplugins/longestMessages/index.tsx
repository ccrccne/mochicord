/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./styles.css";

import { NavContextMenuPatchCallback } from "@api/ContextMenu";
import * as DataStore from "@api/DataStore";
import ErrorBoundary from "@components/ErrorBoundary";
import { definePluginSettings } from "@api/Settings";
import definePlugin, { OptionType } from "@utils/types";
import {
    ChannelStore, FluxDispatcher, GuildStore, Menu, NavigationRouter, RelationshipStore,
    useEffect, useMemo, useReducer, useState, UserStore
} from "@webpack/common";

import { pick } from "../../mochicord/i18n";
import { buildSources, Progress, scan, Signal, Source, SourceState } from "./scanner";
import { Entry, Kind, lengthOf, LongIndex, Order, plain } from "./store";

const STORE_KEY = "LongestMessages_v1";
const TAB_ID = "VC_LONGEST_MESSAGES";
const PAGE = 50;

const settings = definePluginSettings({
    minLen: {
        type: OptionType.NUMBER,
        description: "Caracteres mínimos para que un mensaje salga en la lista (0 = todos)",
        default: 150
    }
});

const index = new LongIndex();
let states: Record<string, SourceState> = {};
let loaded = false;
let saveTimer: ReturnType<typeof setTimeout> | undefined;

let version = 0;
const listeners = new Set<() => void>();
const emit = () => { version++; listeners.forEach(f => f()); };

function save(now = false) {
    const write = () => {
        clearTimeout(saveTimer);
        saveTimer = undefined;
        DataStore.set(STORE_KEY, { entries: index.toJSON(), states });
    };
    if (now) write(); else saveTimer ??= setTimeout(write, 10_000);
}

function useVersion() {
    const [, force] = useReducer((x: number) => x + 1, 0);
    useEffect(() => {
        listeners.add(force);
        return () => void listeners.delete(force);
    }, []);
    return version;
}

const me = () => UserStore.getCurrentUser()?.id as string | undefined;

// ---------- De mensaje de Discord a fila guardada ----------

function kindOf(m: any, guildId: string | null): Kind | null {
    const myId = me();
    if (!myId || !m?.author) return null;
    if (m.author.id === myId) return "mine";
    if (!guildId) return "toMe"; // MD o grupo: todo lo que te escriben
    if (m.mentions?.some((u: any) => (u?.id ?? u) === myId)) return "toMe";
    // A propósito no se mira si la persona está bloqueada o ignorada, ni si el canal está silenciado.
    return null;
}

function addMessage(m: any, guildId: string | null) {
    if (!m?.id || !m.author || (m.type !== 0 && m.type !== 19)) return false;
    guildId ??= m.guild_id ?? ChannelStore.getChannel(m.channel_id)?.guild_id ?? null;
    const kind = kindOf(m, guildId);
    if (!kind) return false;
    const len = lengthOf(m.content);
    if (!len) return false;
    return index.add({
        id: m.id,
        channelId: m.channel_id,
        guildId,
        authorId: m.author.id,
        authorName: m.member?.nick ?? m.author.global_name ?? m.author.globalName ?? m.author.username ?? pick("Desconocido", "Unknown"),
        avatar: m.author.avatar ?? null,
        content: m.content,
        len,
        t: Date.parse(m.timestamp) || Date.now(),
        kind
    });
}

// ---------- Ayudas para mostrar ----------

const userName = (id: string) => {
    const nick = RelationshipStore.getNickname?.(id);
    if (nick) return nick as string;
    const u = UserStore.getUser(id);
    return u ? (u.globalName ?? u.username) : null;
};

function placeOf(e: { channelId: string; guildId: string | null; }) {
    const c = ChannelStore.getChannel(e.channelId);
    if (!e.guildId) {
        if (!c) return "Mensaje directo";
        if (c.name) return `${pick("Grupo", "Group")} · ${c.name}`;
        const names = (c.recipients ?? []).map((r: string) => userName(r) ?? pick("alguien", "someone"));
        return names.length > 1 ? `${pick("Grupo", "Group")} · ${names.join(", ")}` : `${pick("MD con", "DM with")} ${names[0] ?? pick("alguien", "someone")}`;
    }
    return `${GuildStore.getGuild(e.guildId)?.name ?? pick("Servidor", "Server")} › #${c?.name ?? pick("canal", "channel")}`;
}

const avatarUrl = (e: Entry) => e.avatar
    ? `https://cdn.discordapp.com/avatars/${e.authorId}/${e.avatar}.png?size=64`
    : `https://cdn.discordapp.com/embed/avatars/${Number(BigInt(e.authorId) >> 22n) % 6}.png`;

const jump = (e: Entry) => NavigationRouter.transitionTo(`/channels/${e.guildId ?? "@me"}/${e.channelId}/${e.id}`);

const fmtDate = (t: number) => new Date(t).toLocaleString([], { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const num = (n: number) => n.toLocaleString(pick("es", "en"));

// ---------- Filtros (se guardan aunque cambies de pestaña) ----------

interface Filters {
    kind: Kind;
    order: Order;
    place: string; // all | dms | guilds | g:<id> | c:<id>
    person: string;
    personId: string | null;
    text: string;
    minLen: number;
}

const ui: Filters = { kind: "toMe", order: "new", place: "all", person: "", personId: null, text: "", minLen: 0 };

function placeMatches(e: Entry, place: string) {
    if (place === "all") return true;
    if (place === "dms") return !e.guildId;
    if (place === "guilds") return !!e.guildId;
    if (place.startsWith("g:")) return e.guildId === place.slice(2);
    if (place.startsWith("c:")) return e.channelId === place.slice(2);
    return true;
}

function personMatches(e: Entry, f: Filters) {
    if (!f.personId && !f.person.trim()) return true;
    // En "tuyos" la persona es con quien hablabas en el MD; en "para ti", quien lo escribió.
    const ids = e.kind === "toMe" ? [e.authorId] : (ChannelStore.getChannel(e.channelId)?.recipients ?? []);
    if (f.personId) return ids.includes(f.personId);
    const q = plain(f.person.trim());
    return ids.some((id: string) => {
        const u = UserStore.getUser(id);
        const names = [u?.username, u?.globalName, RelationshipStore.getNickname?.(id), id];
        if (e.kind === "toMe") names.push(e.authorName);
        return names.some(n => n && plain(n).includes(q));
    });
}

// ---------- Chats y servidores, leídos o no ----------

/** true si ese MD o servidor ya se leyó hasta el principio. */
function isRead(scope: string) {
    if (scope.startsWith("c:")) return !!states[scope]?.complete;
    if (scope.startsWith("g:")) return !!states[scope + ":mine"]?.complete && !!states[scope + ":toMe"]?.complete;
    return true;
}

const allDMs = () => (ChannelStore.getSortedPrivateChannels?.() ?? []).map((c: any) => ({
    id: c.id as string,
    name: placeOf({ channelId: c.id, guildId: null }),
    recipients: (c.recipients ?? []) as string[]
}));

function nameMatches(id: string, q: string) {
    const u = UserStore.getUser(id);
    return [u?.username, u?.globalName, RelationshipStore.getNickname?.(id)].some(n => n && plain(n).includes(q));
}

// ---------- Lectura de mensajes antiguos (sigue aunque cambies de pestaña) ----------

let running: { signal: Signal; progress: Progress | null; added: number; } | null = null;

function startScan(scope: string, mine: boolean, toMe: boolean) {
    if (running && !running.progress?.finished) running.signal.cancelled = true;
    const signal: Signal = { cancelled: false };
    const run = running = { signal, progress: null as Progress | null, added: 0 };
    const sources = buildSources(scope, mine, toMe);
    let emitTimer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => { clearTimeout(emitTimer); emitTimer = setTimeout(emit, 250); };

    scan(sources, states, (ms, src: Source) => {
        const guildId = src.key.startsWith("g:") ? src.key.split(":")[1] : null;
        for (const m of ms) if (addMessage(m, guildId)) run.added++;
        save();
    }, p => {
        run.progress = p;
        if (p.finished) { index.prune(); save(true); emit(); } else soon();
    }, () => save(), signal);
    emit();
}

// ---------- Pestaña ----------

function Row({ e, rank }: { e: Entry; rank: number; }) {
    const [open, setOpen] = useState(false);
    const long = e.content.length > 400 || e.content.split("\n").length > 6;
    const blocked = RelationshipStore.isBlocked(e.authorId);
    const ignored = RelationshipStore.isIgnored?.(e.authorId);
    const name = e.kind === "mine" ? pick("Tú", "You") : (e.guildId ? e.authorName : (userName(e.authorId) ?? e.authorName));

    return (
        <div className="vc-longest-row" onClick={() => jump(e)} title="Ir al mensaje">
            <div className="vc-longest-rank">{rank}</div>
            <img className="vc-longest-avatar" src={avatarUrl(e)} alt="" />
            <div className="vc-longest-info">
                <div className="vc-longest-top">
                    <span className="vc-longest-name">{name}</span>
                    {blocked && <span className="vc-longest-tag">bloqueado</span>}
                    {!blocked && ignored && <span className="vc-longest-tag">ignorado</span>}
                    <span className="vc-longest-len">{num(e.len)} caracteres</span>
                    <span className="vc-longest-time">{fmtDate(e.t)}</span>
                </div>
                <div className="vc-longest-place">{placeOf(e)}</div>
                <div translate="no" className={"vc-longest-content" + (open ? " vc-longest-open" : "")}>{e.content}</div>
                {long && (
                    <button className="vc-longest-link" onClick={ev => { ev.stopPropagation(); setOpen(!open); }}>
                        {open ? "Ver menos" : "Ver completo"}
                    </button>
                )}
            </div>
        </div>
    );
}

function ScanBox() {
    useVersion();
    const [scope, setScope] = useState("all");
    const [mine, setMine] = useState(true);
    const [toMe, setToMe] = useState(true);
    const [sure, setSure] = useState(false);

    const p = running?.progress;
    const busy = !!running && !p?.finished;
    const guilds = Object.values(GuildStore.getGuilds()).sort((a: any, b: any) => a.name.localeCompare(b.name));
    const dms = (ChannelStore.getSortedPrivateChannels?.() ?? []).slice(0, 300);

    const keys = Object.keys(states);
    const complete = keys.filter(k => states[k].complete).length;

    return (
        <div className="vc-longest-box">
            <div className="vc-longest-boxtitle">Leer mensajes anteriores</div>
            <p className="vc-longest-muted">
                Lee tus MD y grupos enteros, y en los servidores tus mensajes y los que te mencionan. La primera vez puede tardar;
                si lo paras, la próxima vez sigue donde se quedó y después solo lee lo nuevo. Los mensajes nuevos se guardan solos.
            </p>
            <div className="vc-longest-line">
                <select className="vc-longest-select" value={scope} onChange={e => setScope(e.currentTarget.value)} disabled={busy}>
                    <option value="all">Todo (MD, grupos y servidores)</option>
                    <option value="dms">Solo MD y grupos</option>
                    <option value="guilds">Solo servidores</option>
                    <optgroup label="Un servidor">
                        {guilds.map((g: any) => <option key={g.id} value={"g:" + g.id}>{g.name}</option>)}
                    </optgroup>
                    <optgroup label="Un MD o grupo">
                        {dms.map((c: any) => <option key={c.id} value={"c:" + c.id}>{placeOf({ channelId: c.id, guildId: null })}</option>)}
                    </optgroup>
                </select>
                {busy
                    ? <button className="vc-longest-btn vc-longest-stop" onClick={() => { running!.signal.cancelled = true; }}>Parar</button>
                    : <button className="vc-longest-btn" disabled={!mine && !toMe} onClick={() => startScan(scope, mine, toMe)}>Leer</button>}
            </div>
            <div className="vc-longest-line">
                <label className="vc-longest-check">
                    <input type="checkbox" checked={mine} disabled={busy} onChange={e => setMine(e.currentTarget.checked)} />
                    Mis mensajes
                </label>
                <label className="vc-longest-check">
                    <input type="checkbox" checked={toMe} disabled={busy} onChange={e => setToMe(e.currentTarget.checked)} />
                    Mensajes para mí
                </label>
            </div>

            {running && p && (
                <div className="vc-longest-status">
                    {!p.finished
                        ? <>{pick("Leyendo", "Reading")} {p.done + 1} {pick("de", "of")} {p.total} · {p.place} · {num(p.read)} {pick("mensajes leídos", "messages read")}, {num(running.added)} {pick("guardados", "kept")}</>
                        : <>{p.stopped ? pick("Parado", "Stopped") : pick("Listo", "Done")}: {num(p.read)} {pick("mensajes leídos", "messages read")}, {num(running.added)} {pick("guardados", "kept")}.</>}
                </div>
            )}

            <div className="vc-longest-muted">
                {pick("Guardados", "Kept")}: {num(index.query({ kind: "mine", order: "desc" }).length)} {pick("tuyos", "yours")} · {num(index.query({ kind: "toMe", order: "desc" }).length)} {pick("para ti", "to you")}
                {keys.length > 0 && <> · {complete} {pick("de", "of")} {keys.length} {pick("sitios leídos hasta el principio", "places read to the beginning")}</>}
                {!busy && index.entries.size > 0 && (
                    <button className="vc-longest-link" onClick={() => {
                        if (!sure) { setSure(true); return; }
                        index.entries.clear();
                        states = {};
                        running = null;
                        setSure(false);
                        save(true);
                        emit();
                    }}>{sure ? "¿Seguro? Pulsa otra vez" : "Olvidar todo"}</button>
                )}
            </div>
        </div>
    );
}

function LongestTab() {
    const v = useVersion();
    const [f, setF] = useState<Filters>({ ...ui });
    const [shown, setShown] = useState(PAGE);
    const set = (patch: Partial<Filters>) => {
        Object.assign(ui, patch);
        if (patch.minLen !== undefined) settings.store.minLen = patch.minLen;
        setF({ ...ui });
        setShown(PAGE);
    };

    // si se abrió desde el clic derecho, recoger el filtro nuevo
    useEffect(() => { setF({ ...ui }); }, [v]);

    const results = useMemo(() => index.query({
        kind: f.kind,
        order: f.order,
        minLen: f.minLen,
        text: f.text,
        match: e => placeMatches(e, f.place) && personMatches(e, f)
    }), [v, f]);

    // todos tus servidores y MD, aunque todavía no se hayan leído
    const places = useMemo(() => ({
        guilds: Object.values(GuildStore.getGuilds()).map((g: any) => ({ id: g.id as string, name: g.name as string }))
            .sort((a, b) => a.name.localeCompare(b.name)),
        dms: allDMs().sort((a, b) => a.name.localeCompare(b.name))
    }), [v]);

    const personLabel = f.personId ? (userName(f.personId) ?? f.personId) : null;

    // chats sin leer que tienen que ver con lo que buscas: para leerlos con un clic
    const toRead = useMemo(() => {
        const out: { scope: string; label: string; }[] = [];
        const busy = !!running && !running.progress?.finished;
        if (busy) return out;
        if ((f.place.startsWith("c:") || f.place.startsWith("g:")) && !isRead(f.place)) {
            const name = f.place.startsWith("g:") ? GuildStore.getGuild(f.place.slice(2))?.name ?? pick("este servidor", "this server") : placeOf({ channelId: f.place.slice(2), guildId: null });
            out.push({ scope: f.place, label: name });
        }
        const q = plain(f.person.trim());
        if (f.personId || q.length >= 2) {
            for (const c of allDMs()) {
                if (out.length >= 6) break;
                const hit = f.personId ? c.recipients.includes(f.personId) : c.recipients.some(id => nameMatches(id, q));
                if (hit && !isRead("c:" + c.id) && !out.some(o => o.scope === "c:" + c.id)) out.push({ scope: "c:" + c.id, label: c.name });
            }
        }
        return out;
    }, [v, f]);

    return (
        <div className="vc-longest-page">
            <h2 className="vc-longest-title">Mensajes más largos</h2>
            <p className="vc-longest-sub">
                Tus mensajes más largos y los más largos que te han escrito, en MD, grupos y servidores.
                Salen también los de personas bloqueadas, ignoradas o silenciadas. Pulsa uno para ir a él.
            </p>

            <ScanBox />

            <div className="vc-longest-views">
                <button className={f.kind === "toMe" ? "vc-longest-view-on" : ""} onClick={() => set({ kind: "toMe" })}>Para mí</button>
                <button className={f.kind === "mine" ? "vc-longest-view-on" : ""} onClick={() => set({ kind: "mine" })}>Míos</button>
            </div>

            <div className="vc-longest-filters">
                {personLabel
                    ? <span className="vc-longest-chip">
                        {pick("Persona", "Person")}: {personLabel}
                        <button aria-label="Quitar persona" onClick={() => set({ personId: null })}>×</button>
                    </span>
                    : <input
                        className="vc-longest-input"
                        placeholder={f.kind === "toMe" ? "Persona que lo escribió…" : "Persona del MD…"}
                        value={f.person}
                        onChange={e => set({ person: e.currentTarget.value })}
                    />}
                <select className="vc-longest-select" value={f.place} onChange={e => set({ place: e.currentTarget.value })}>
                    <option value="all">En todas partes</option>
                    <option value="dms">MD y grupos</option>
                    <option value="guilds">Servidores</option>
                    {places.dms.length > 0 && <optgroup label="MD o grupo">
                        {places.dms.map(c => <option key={c.id} value={"c:" + c.id}>{c.name}{isRead("c:" + c.id) ? "" : pick(" · sin leer", " · not read")}</option>)}
                    </optgroup>}
                    {places.guilds.length > 0 && <optgroup label="Servidor">
                        {places.guilds.map(g => <option key={g.id} value={"g:" + g.id}>{g.name}{isRead("g:" + g.id) ? "" : pick(" · sin leer", " · not read")}</option>)}
                    </optgroup>}
                    {f.place !== "all" && f.place !== "dms" && f.place !== "guilds"
                        && !places.guilds.some(g => "g:" + g.id === f.place) && !places.dms.some(c => "c:" + c.id === f.place)
                        && <option value={f.place}>{f.place.startsWith("g:") ? GuildStore.getGuild(f.place.slice(2))?.name ?? pick("Servidor", "Server") : placeOf({ channelId: f.place.slice(2), guildId: null })}</option>}
                </select>
                <input
                    className="vc-longest-input"
                    placeholder="Que contenga…"
                    value={f.text}
                    onChange={e => set({ text: e.currentTarget.value })}
                />
                <select className="vc-longest-select" value={f.order} onChange={e => set({ order: e.currentTarget.value as any })}>
                    <option value="new">Más nuevos primero</option>
                    <option value="old">Más antiguos primero</option>
                    <option value="desc">Más largos primero</option>
                    <option value="asc">Más cortos primero</option>
                </select>
                <label className="vc-longest-check">
                    Mínimo
                    <input
                        className="vc-longest-input vc-longest-num"
                        type="number" min={0} step={50}
                        value={f.minLen || ""}
                        placeholder="0"
                        onChange={e => set({ minLen: Math.max(0, Number(e.currentTarget.value) || 0) })}
                    />
                    caracteres
                </label>
            </div>

            {toRead.length > 0 && (
                <div className="vc-longest-status vc-longest-toread">
                    <span>Sin leer todavía:</span>
                    {toRead.map(o => (
                        <button key={o.scope} className="vc-longest-btn vc-longest-small" onClick={() => startScan(o.scope, true, true)}>
                            {pick("Leer", "Read")} {o.label}
                        </button>
                    ))}
                </div>
            )}

            <div className="vc-longest-list">
                <div className="vc-longest-muted">{num(results.length)} mensajes</div>
                {results.slice(0, shown).map((e, i) => <Row key={e.id} e={e} rank={f.order === "asc" ? results.length - i : i + 1} />)}
                {results.length > shown && (
                    <button className="vc-longest-more" onClick={() => setShown(shown + PAGE)}>{pick("Mostrar", "Show")} {Math.min(PAGE, results.length - shown)} {pick("más", "more")}</button>
                )}
                {results.length === 0 && (
                    <div className="vc-longest-empty">
                        {index.entries.size === 0
                            ? "Aún no hay mensajes guardados. Pulsa «Leer» arriba para leer tus mensajes anteriores."
                            : "Ningún mensaje coincide con estos filtros."}
                    </div>
                )}
            </div>
        </div>
    );
}

// ---------- Abrir la pestaña desde el clic derecho ----------

function openTab(patch: Partial<Filters>) {
    Object.assign(ui, { person: "", personId: null, place: "all", text: "" }, patch);
    NavigationRouter.transitionTo("/channels/@me");
    setTimeout(() => {
        FluxDispatcher.dispatch({ type: "FRIENDS_SET_SECTION", section: TAB_ID } as any);
        emit();
    }, 50);
}

const userMenu: NavContextMenuPatchCallback = (children, { user }: { user?: any; }) => {
    if (!user?.id) return;
    const self = user.id === me();
    children.push(
        <Menu.MenuItem
            id="vc-longest-user"
            label={self ? "Mis mensajes más largos" : "Sus mensajes más largos"}
            action={() => openTab(self ? { kind: "mine" } : { kind: "toMe", personId: user.id })}
        />
    );
};

const guildMenu: NavContextMenuPatchCallback = (children, { guild }: { guild?: any; }) => {
    if (!guild?.id) return;
    children.push(
        <Menu.MenuItem id="vc-longest-guild" label="Mensajes más largos aquí" action={() => openTab({ place: "g:" + guild.id })} />
    );
};

const groupMenu: NavContextMenuPatchCallback = (children, { channel }: { channel?: any; }) => {
    if (!channel?.id) return;
    children.push(
        <Menu.MenuItem id="vc-longest-gdm" label="Mensajes más largos aquí" action={() => openTab({ place: "c:" + channel.id })} />
    );
};

export default definePlugin({
    name: "LongestMessages",
    description: "Busca tus mensajes más largos y los más largos que te han escrito (MD, grupos y servidores), aunque la persona esté bloqueada o el canal silenciado. Pestaña «Largos» en Amigos.",
    authors: [{ name: "cancercocaine", id: 1425095870399123662n }],
    settings,

    patches: [
        {
            // Página de Amigos: pestaña "Largos" antes de "Añadir amigo" y su contenido.
            find: "#{intl::FRIENDS_SECTION_ONLINE}),className:",
            replacement: [
                {
                    match: /className:(\i\.\i)\}(?=,\{id:\i\.\i\.ADD_FRIEND,show:!0)/,
                    replace: `$&,{id:"${TAB_ID}",show:!0,content:$self.tabName(),ariaLabel:$self.tabName(),announceName:$self.tabName(),className:$1}`
                },
                {
                    match: /(\i)===\i\.\i\.ADD_FRIEND\?(?=\(0,\i\.jsx\)\(\i,\{\}\):\(0,\i\.jsx\)\(\i,\{titleId:)/,
                    replace: `$1==="${TAB_ID}"?$self.renderTab():$&`
                }
            ]
        }
    ],

    contextMenus: {
        "user-context": userMenu,
        "guild-context": guildMenu,
        "gdm-context": groupMenu
    },

    tabName: () => pick("Largos", "Longest"),
    renderTab: () => <ErrorBoundary><LongestTab /></ErrorBoundary>,

    flux: {
        MESSAGE_CREATE({ message, guildId, optimistic }: any) {
            if (optimistic || !loaded) return;
            if (addMessage(message, guildId ?? null)) { save(); emit(); }
        },
        MESSAGE_UPDATE({ message }: any) {
            if (!loaded || typeof message?.content !== "string") return;
            if (index.update(message.id, message.content)) { save(); emit(); }
            else if (!index.entries.has(message.id) && message.author && addMessage(message, message.guild_id ?? null)) { save(); emit(); }
        }
    },

    async start() {
        const saved = await DataStore.get(STORE_KEY);
        index.load(saved?.entries);
        states = saved?.states ?? {};
        ui.minLen = settings.store.minLen ?? 150;
        loaded = true;
        emit();
    },

    stop() {
        if (running) running.signal.cancelled = true;
        loaded = false;
        save(true);
    }
});
