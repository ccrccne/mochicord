/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./styles.css";

import * as DataStore from "@api/DataStore";
import { showNotification } from "@api/Notifications";
import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import definePlugin, { OptionType } from "@utils/types";
import {
    ChannelStore, GuildStore, NavigationRouter, RelationshipStore, SelectedChannelStore,
    useEffect, useReducer, useRef, useState, UserStore
} from "@webpack/common";

import { pick } from "../../mochicord/i18n";
import { findWords, Hit, parseWords } from "./match";
import { Found, Progress, searchEverywhere } from "./search";

const STORE_KEY = "WordAlerts_v1";
const MAX_ALERTS = 300;
const TAB_ID = "VC_WORD_ALERTS";

const settings = definePluginSettings({
    words: {
        type: OptionType.STRING,
        description: "Palabras o frases que quieres vigilar, separadas por comas",
        default: "",
        multiline: true
    },
    wholeWord: {
        type: OptionType.BOOLEAN,
        description: "Solo palabras completas (\"sol\" no avisa con \"soldado\")",
        default: true
    },
    includeBots: {
        type: OptionType.BOOLEAN,
        description: "Avisar también de mensajes de bots",
        default: true
    },
    popup: {
        type: OptionType.BOOLEAN,
        description: "Mostrar un aviso en pantalla (si no, solo se guarda en la lista)",
        default: true
    }
});

interface Alert {
    id: string;
    channelId: string;
    guildId: string | null;
    authorId: string;
    authorName: string;
    avatar: string;
    content: string;
    hits: Hit[];
    t: number;
    edited?: boolean;
}

let alerts: Alert[] = [];
let unseen = 0;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
const alerted = new Set<string>();

const listeners = new Set<() => void>();
const emit = () => listeners.forEach(f => f());

function save() {
    saveTimer ??= setTimeout(() => {
        saveTimer = undefined;
        DataStore.set(STORE_KEY, { alerts, unseen });
    }, 3000);
}

function useAlerts() {
    const [, force] = useReducer((x: number) => x + 1, 0);
    useEffect(() => {
        listeners.add(force);
        return () => void listeners.delete(force);
    }, []);
    return alerts;
}

const words = () => parseWords(settings.store.words);

function placeOf(channelId: string, guildId: string | null) {
    const channel = ChannelStore.getChannel(channelId);
    if (!guildId) {
        if (!channel) return pick("Mensaje directo", "Direct message");
        return channel.name ? `${pick("Grupo", "Group")} · ${channel.name}` : pick("Mensaje directo", "Direct message");
    }
    const guild = GuildStore.getGuild(guildId);
    return `${guild?.name ?? pick("Servidor", "Server")} › #${channel?.name ?? pick("canal", "channel")}`;
}

function jump(m: { id: string; channelId: string; guildId: string | null; }) {
    NavigationRouter.transitionTo(`/channels/${m.guildId ?? "@me"}/${m.channelId}/${m.id}`);
}

function avatarOf(author: any) {
    return author?.avatar
        ? `https://cdn.discordapp.com/avatars/${author.id}/${author.avatar}.png?size=64`
        : "https://cdn.discordapp.com/embed/avatars/0.png";
}

const nameOf = (author: any, member?: any) =>
    member?.nick ?? author?.global_name ?? author?.globalName ?? author?.username ?? pick("Desconocido", "Unknown");

function check(message: any, guildId: string | null, edited: boolean) {
    const author = message?.author;
    if (!author || !message.content || !message.id || alerted.has(message.id)) return;
    if (author.id === UserStore.getCurrentUser()?.id) return;
    if (author.bot && !settings.store.includeBots) return;

    // A propósito no se mira si la persona está bloqueada o ignorada, ni si el canal o servidor está silenciado.
    const hits = findWords(message.content, words(), settings.store.wholeWord);
    if (!hits.length) return;

    alerted.add(message.id);
    const alert: Alert = {
        id: message.id,
        channelId: message.channel_id,
        guildId: guildId ?? message.guild_id ?? ChannelStore.getChannel(message.channel_id)?.guild_id ?? null,
        authorId: author.id,
        authorName: nameOf(author, message.member),
        avatar: avatarOf(author),
        content: message.content,
        hits,
        t: Date.now(),
        edited
    };

    alerts.unshift(alert);
    if (alerts.length > MAX_ALERTS) alerts.length = MAX_ALERTS;
    unseen++;
    save();
    emit();

    const lookingAtIt = SelectedChannelStore.getChannelId() === alert.channelId && document.hasFocus();
    if (settings.store.popup && !lookingAtIt) {
        const blocked = RelationshipStore.isBlocked(author.id) ? pick(" (bloqueado)", " (blocked)") : "";
        const found = [...new Set(hits.map(h => h.word))].join(", ");
        showNotification({
            title: `«${found}» · ${alert.authorName}${blocked}`,
            body: `${placeOf(alert.channelId, alert.guildId)}: ${alert.content.slice(0, 180)}`,
            icon: alert.avatar,
            onClick: () => jump(alert)
        });
    }
}

// ---------- Piezas de la pestaña ----------

function Highlighted({ text, hits }: { text: string; hits: Hit[]; }) {
    const parts: React.ReactNode[] = [];
    let pos = 0;
    for (const h of hits) {
        if (h.start < pos) continue;
        parts.push(text.slice(pos, h.start));
        parts.push(<mark key={h.start} translate="no" className="vc-wordalerts-mark">{text.slice(h.start, h.end)}</mark>);
        pos = h.end;
    }
    parts.push(text.slice(pos));
    return <>{parts}</>;
}

const fmt = (t: number) => {
    const d = new Date(t);
    const today = new Date().toDateString() === d.toDateString();
    return today
        ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
        : d.toLocaleString([], { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
};

function MessageRow({ m, avatar, name, authorId, content, hits, t, edited }: {
    m: { id: string; channelId: string; guildId: string | null; };
    avatar: string; name: string; authorId: string; content: string; hits: Hit[]; t: number; edited?: boolean;
}) {
    const blocked = RelationshipStore.isBlocked(authorId);
    return (
        <div className="vc-wordalerts-row" onClick={() => jump(m)}>
            <img className="vc-wordalerts-avatar" src={avatar} alt="" />
            <div className="vc-wordalerts-info">
                <div className="vc-wordalerts-top">
                    <span className="vc-wordalerts-name">{name}</span>
                    {blocked && <span className="vc-wordalerts-blocked">bloqueado</span>}
                    {edited && <span className="vc-wordalerts-edited">editado</span>}
                    <span className="vc-wordalerts-time">{fmt(t)}</span>
                </div>
                <div className="vc-wordalerts-place">{placeOf(m.channelId, m.guildId)}</div>
                <div className="vc-wordalerts-content"><Highlighted text={content} hits={hits} /></div>
            </div>
        </div>
    );
}

function WordEditor({ onPick }: { onPick(w: string): void; }) {
    const [list, setList] = useState(words());
    const [text, setText] = useState("");

    const update = (next: string[]) => {
        settings.store.words = next.join(", ");
        setList(next);
    };
    const add = () => {
        const extra = parseWords(text).filter(w => !list.includes(w));
        if (extra.length) update([...list, ...extra]);
        setText("");
    };

    return (
        <div className="vc-wordalerts-editor">
            <div className="vc-wordalerts-chips">
                {list.length === 0 && <span className="vc-wordalerts-hint">Aún no vigilas ninguna palabra.</span>}
                {list.map(w => (
                    <span key={w} className="vc-wordalerts-chip">
                        <span className="vc-wordalerts-chip-text" title="Buscar en mensajes anteriores" onClick={() => onPick(w)}>{w}</span>
                        <button aria-label={`${pick("Quitar", "Remove")} ${w}`} onClick={() => update(list.filter(x => x !== w))}>×</button>
                    </span>
                ))}
            </div>
            <div className="vc-wordalerts-add">
                <input
                    className="vc-wordalerts-input"
                    placeholder="Vigilar una palabra o frase nueva (Enter)…"
                    value={text}
                    onChange={e => setText(e.currentTarget.value)}
                    onKeyDown={e => { if (e.key === "Enter") add(); }}
                />
                <button className="vc-wordalerts-btn" onClick={add}>Vigilar</button>
            </div>
        </div>
    );
}

function AlertsList() {
    const list = useAlerts();
    useEffect(() => {
        if (unseen) { unseen = 0; save(); emit(); }
    }, [list.length]);

    return (
        <div className="vc-wordalerts-list">
            {list.length === 0 && <div className="vc-wordalerts-empty">Todavía nadie ha escrito tus palabras desde que las vigilas.</div>}
            {list.map(a => (
                <MessageRow
                    key={a.id} m={a} avatar={a.avatar} name={a.authorName} authorId={a.authorId}
                    content={a.content} hits={a.hits} t={a.t} edited={a.edited}
                />
            ))}
            {list.length > 0 && (
                <button className="vc-wordalerts-clear" onClick={() => { alerts = []; unseen = 0; save(); emit(); }}>
                    Vaciar lista de avisos
                </button>
            )}
        </div>
    );
}

// La búsqueda sigue viva aunque cambies de pestaña.
let lastSearch: { query: string; progress: Progress | null; signal: { cancelled: boolean; }; } | null = null;

function PastSearch({ picked }: { picked: { q: string; n: number; } | null; }) {
    const [query, setQuery] = useState(lastSearch?.query ?? "");
    const [includeDMs, setIncludeDMs] = useState(true);
    const [, force] = useReducer((x: number) => x + 1, 0);
    const mounted = useRef(true);
    useEffect(() => () => { mounted.current = false; }, []);

    const run = (q: string) => {
        q = q.trim();
        if (!q) return;
        if (lastSearch) lastSearch.signal.cancelled = true;
        const signal = { cancelled: false };
        lastSearch = { query: q, progress: null, signal };
        force();
        searchEverywhere(q, includeDMs, p => {
            if (lastSearch?.signal !== signal) return;
            lastSearch.progress = p;
            if (mounted.current) force();
        }, signal);
    };

    // Al pulsar una palabra vigilada se busca directamente.
    useEffect(() => {
        if (!picked) return;
        setQuery(picked.q);
        if (picked.q !== lastSearch?.query || lastSearch.signal.cancelled) run(picked.q);
    }, [picked?.n]);

    const p = lastSearch?.progress;
    const results: Found[] = p?.results ?? [];
    const searchWords = lastSearch ? [lastSearch.query] : [];

    return (
        <div className="vc-wordalerts-list">
            <div className="vc-wordalerts-add">
                <input
                    className="vc-wordalerts-input"
                    placeholder="¿Quién ha escrito…? (palabra o frase)"
                    value={query}
                    onChange={e => setQuery(e.currentTarget.value)}
                    onKeyDown={e => { if (e.key === "Enter") run(query); }}
                />
                <button className="vc-wordalerts-btn" onClick={() => run(query)}>Buscar</button>
            </div>
            <label className="vc-wordalerts-check">
                <input type="checkbox" checked={includeDMs} onChange={e => setIncludeDMs(e.currentTarget.checked)} />
                Buscar también en mensajes directos y grupos (tarda más)
            </label>

            {lastSearch && (
                <div className="vc-wordalerts-status">
                    {!p?.finished
                        ? <>{pick("Buscando", "Searching")} «{lastSearch.query}»… {p ? `${p.done} ${pick("de", "of")} ${p.total}` : ""}{p?.place ? ` · ${p.place}` : ""}
                            <button className="vc-wordalerts-link" onClick={() => { lastSearch!.signal.cancelled = true; lastSearch!.progress = { ...p!, finished: true }; force(); }}>Parar</button></>
                        : <>{results.length} {pick("mensajes con", "messages with")} «{lastSearch.query}»{p.more > 0 ? pick(` (y ${p.more} más antiguos que no se cargaron)`, ` (and ${p.more} older ones that were not loaded)`) : ""}</>}
                </div>
            )}

            {results.map(r => (
                <MessageRow
                    key={r.id} m={r} avatar={avatarOf(r.author)} name={nameOf(r.author, r.member)} authorId={r.author?.id}
                    content={r.content} hits={findWords(r.content, searchWords, false)} t={Date.parse(r.timestamp)}
                />
            ))}
            {p?.finished && results.length === 0 && <div className="vc-wordalerts-empty">Nadie ha escrito eso en los sitios donde puedes leer.</div>}
        </div>
    );
}

function AlertsTab() {
    const list = useAlerts();
    const [view, setView] = useState<"alerts" | "search">(lastSearch ? "search" : "alerts");
    const [picked, setPicked] = useState<{ q: string; n: number; } | null>(null);

    return (
        <div className="vc-wordalerts-page">
            <h2 className="vc-wordalerts-title">Alertas de palabras</h2>
            <p className="vc-wordalerts-sub">
                En todos tus servidores, mensajes directos y grupos, aunque estén silenciados o la persona esté bloqueada.
                Pulsa una palabra para ver quién la escribió antes.
            </p>
            <WordEditor onPick={w => { setPicked(p => ({ q: w, n: (p?.n ?? 0) + 1 })); setView("search"); }} />

            <div className="vc-wordalerts-views">
                <button className={view === "alerts" ? "vc-wordalerts-view-on" : ""} onClick={() => setView("alerts")}>
                    {pick("Avisos", "Alerts")}{list.length ? ` (${list.length})` : ""}
                </button>
                <button className={view === "search" ? "vc-wordalerts-view-on" : ""} onClick={() => setView("search")}>
                    Buscar en mensajes anteriores
                </button>
            </div>

            {view === "alerts" ? <AlertsList /> : <PastSearch picked={picked} />}
        </div>
    );
}

function TabLabel() {
    useAlerts();
    return (
        <span className="vc-wordalerts-tablabel">
            Alertas
            {unseen > 0 && <span className="vc-wordalerts-tabbadge">{unseen > 99 ? "99+" : unseen}</span>}
        </span>
    );
}

export default definePlugin({
    name: "WordAlerts",
    description: "Te avisa cuando alguien escribe las palabras que elijas y te deja buscar quién las escribió antes, aunque esté bloqueado o el canal silenciado. Pestaña «Alertas» en Amigos.",
    authors: [{ name: "cancercocaine", id: 1425095870399123662n }],
    settings,

    patches: [
        {
            // Página de Amigos: pestaña "Alertas" antes de "Añadir amigo" y su contenido.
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

    tabName: () => pick("Alertas", "Alerts"),
    renderTab: () => <ErrorBoundary><AlertsTab /></ErrorBoundary>,
    renderTabLabel: () => <ErrorBoundary noop><TabLabel /></ErrorBoundary>,

    flux: {
        MESSAGE_CREATE({ message, guildId, optimistic }: any) {
            if (optimistic) return;
            check(message, guildId ?? null, false);
        },
        MESSAGE_UPDATE({ message, guildId }: any) {
            check(message, guildId ?? null, true);
        }
    },

    async start() {
        const saved = await DataStore.get(STORE_KEY);
        alerts = saved?.alerts ?? [];
        unseen = saved?.unseen ?? 0;
        alerts.forEach(a => alerted.add(a.id));
        emit();
    },

    stop() {
        if (lastSearch) lastSearch.signal.cancelled = true;
        clearTimeout(saveTimer);
        saveTimer = undefined;
        DataStore.set(STORE_KEY, { alerts, unseen });
    }
});
