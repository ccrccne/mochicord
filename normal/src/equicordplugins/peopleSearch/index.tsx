/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./styles.css";

import { addServerListElement, removeServerListElement, ServerListRenderPosition } from "@api/ServerList";
import ErrorBoundary from "@components/ErrorBoundary";
import { copyWithToast, openUserProfile } from "@utils/discord";
import definePlugin from "@utils/types";
import { RenderModalProps } from "@vencord/discord-types";
import {
    ChannelActionCreators, FluxDispatcher, GuildMemberStore, GuildStore, IconUtils, Modal, openModal,
    RelationshipStore, Tooltip, useEffect, useMemo, useRef, useState, UserStore
} from "@webpack/common";

import { pick } from "../../mochicord/i18n";

const MAX_RESULTS = 60;
const SERVER_SEARCH_DELAY = 350;

// ---------- Comparar nombres ----------

// Quita tildes, letras "decoradas" (𝓵𝓾𝓷𝓪 → luna) y mayúsculas.
const norm = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
// Igual, pero solo letras y números (x_luna.x → xlunax).
const compact = (s: string) => norm(s).replace(/[^\p{L}\p{N}]/gu, "");

// Cuántas letras hay que cambiar para que q aparezca en algún sitio dentro de n.
function looseDistance(q: string, n: string) {
    let prev = new Array(n.length + 1).fill(0);
    for (let i = 1; i <= q.length; i++) {
        const cur = [i];
        for (let j = 1; j <= n.length; j++) {
            cur[j] = Math.min(
                prev[j] + 1,
                cur[j - 1] + 1,
                prev[j - 1] + (q[i - 1] === n[j - 1] ? 0 : 1)
            );
        }
        prev = cur;
    }
    return Math.min(...prev);
}

// Las letras de q aparecen en orden dentro de n (lna → luna).
function inOrder(q: string, n: string) {
    let i = 0;
    for (const c of n) if (c === q[i] && ++i === q.length) return true;
    return false;
}

function score(name: string, q: string, qc: string) {
    const n = norm(name);
    if (n === q) return 100;
    if (n.startsWith(q)) return 90;
    if (n.split(/[^\p{L}\p{N}]+/u).some(w => w.startsWith(q))) return 80;
    if (n.includes(q)) return 70;

    const nc = compact(name);
    if (!qc) return 0;
    if (nc.includes(qc)) return 60;
    if (qc.length >= 4 && looseDistance(qc, nc) <= (qc.length >= 7 ? 2 : 1)) return 45;
    if (qc.length >= 3 && inOrder(qc, nc)) return 30;
    return 0;
}

// ---------- Reunir a las personas de tus servidores ----------

// Nombres antiguos guardados por el plugin NameHistory, si lo tienes activado.
function pastNames(id: string): string[] {
    try {
        if (!Vencord.Plugins.isPluginEnabled("NameHistory")) return [];
        return (Vencord.Plugins.plugins.NameHistory as any)?.pastNames?.(id) ?? [];
    } catch {
        return [];
    }
}

interface Person {
    id: string;
    names: Set<string>;
    guilds: Map<string, string | null>; // servidor → apodo ahí
}

function buildIndex() {
    const me = UserStore.getCurrentUser()?.id;
    const people = new Map<string, Person>();

    const get = (id: string) => {
        let p = people.get(id);
        if (!p) {
            p = { id, names: new Set(), guilds: new Map() };
            const user = UserStore.getUser(id) as any;
            if (user) {
                p.names.add(user.username);
                if (user.globalName) p.names.add(user.globalName);
            }
            const friendNick = RelationshipStore.getNickname(id);
            if (friendNick) p.names.add(friendNick);
            for (const old of pastNames(id)) p.names.add(old);
            people.set(id, p);
        }
        return p;
    };

    for (const guildId of Object.keys(GuildStore.getGuilds())) {
        for (const member of GuildMemberStore.getMembers(guildId) ?? []) {
            if (member.userId === me || UserStore.getUser(member.userId)?.bot) continue;
            const p = get(member.userId);
            p.guilds.set(guildId, member.nick ?? null);
            if (member.nick) p.names.add(member.nick);
        }
    }

    // Amigos y también bloqueados/ignorados, aunque no compartan servidor contigo.
    for (const id of RelationshipStore.getFriendIDs()) get(id);
    for (const id of RelationshipStore.getBlockedIDs?.() ?? []) get(id);
    for (const id of RelationshipStore.getIgnoredIDs?.() ?? []) get(id);

    return people;
}

function search(people: Map<string, Person>, query: string) {
    const q = norm(query.trim().replace(/^@/, ""));
    const qc = compact(q);
    if (!q) return [];

    const found: { person: Person; score: number; friend: boolean; }[] = [];
    for (const person of people.values()) {
        let best = 0;
        for (const name of person.names) best = Math.max(best, score(name, q, qc));
        if (best) found.push({ person, score: best, friend: RelationshipStore.isFriend(person.id), });
    }

    return found
        .sort((a, b) =>
            b.score - a.score
            || Number(b.friend) - Number(a.friend)
            || b.person.guilds.size - a.person.guilds.size)
        .slice(0, MAX_RESULTS);
}

// Pide a Discord los miembros que empiezan por ese texto en todos tus servidores
// (los servidores grandes no tienen a todos cargados).
function askServers(query: string) {
    const guildIds = Object.keys(GuildStore.getGuilds());
    for (let i = 0; i < guildIds.length; i += 100) {
        FluxDispatcher.dispatch({
            type: "GUILD_MEMBERS_REQUEST",
            guildIds: guildIds.slice(i, i + 100),
            query,
            limit: 10,
            presences: false
        });
    }
}

// Se vuelve a dibujar cuando llegan miembros nuevos.
function useMembersVersion() {
    const [version, setVersion] = useState(0);
    useEffect(() => {
        let timer: any;
        const bump = () => {
            clearTimeout(timer);
            timer = setTimeout(() => setVersion(v => v + 1), 150);
        };
        const events = ["GUILD_MEMBERS_CHUNK_BATCH", "GUILD_MEMBERS_CHUNK", "GUILD_MEMBER_ADD", "GUILD_MEMBER_UPDATE"];
        events.forEach(e => FluxDispatcher.subscribe(e, bump));
        return () => {
            clearTimeout(timer);
            events.forEach(e => FluxDispatcher.unsubscribe(e, bump));
        };
    }, []);
    return version;
}

// ---------- Ventana ----------

function GuildIcons({ person }: { person: Person; }) {
    const list = [...person.guilds].map(([id, nick]) => ({ guild: GuildStore.getGuild(id), nick })).filter(g => g.guild);
    if (!list.length) return null;
    const shown = list.slice(0, 6);

    return (
        <div className="vc-psearch-guilds">
            {shown.map(({ guild, nick }) => {
                const icon = IconUtils.getGuildIconURL({ id: guild!.id, icon: guild!.icon ?? undefined, size: 32 });
                return (
                    <Tooltip key={guild!.id} text={nick ? `${guild!.name} · ${nick}` : guild!.name}>
                        {props => icon
                            ? <img {...props} className="vc-psearch-guild" src={icon} alt="" />
                            : <span {...props} className="vc-psearch-guild vc-psearch-guild-text">{guild!.name.split(/\s+/).map(w => w[0]).join("").slice(0, 3)}</span>}
                    </Tooltip>
                );
            })}
            {list.length > shown.length && <span className="vc-psearch-more">+{list.length - shown.length}</span>}
        </div>
    );
}

function Row({ person, friend, active, onClose, onHover }: { person: Person; friend: boolean; active: boolean; onClose(): void; onHover(): void; }) {
    const user = UserStore.getUser(person.id) as any;
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => { if (active) ref.current?.scrollIntoView({ block: "nearest" }); }, [active]);
    if (!user) return null;

    const display = RelationshipStore.getNickname(person.id) ?? user.globalName ?? user.username;
    const nicks = [...new Set([...person.guilds.values()].filter(Boolean))] as string[];
    const before = pastNames(person.id);

    return (
        <div
            ref={ref}
            className={"vc-psearch-row" + (active ? " vc-psearch-active" : "")}
            onMouseEnter={onHover}
            onClick={() => openUserProfile(person.id).catch(() => { })}
        >
            <img className="vc-psearch-avatar" src={user.getAvatarURL(undefined, 64)} alt="" />
            <div className="vc-psearch-info">
                <div className="vc-psearch-name">
                    {display}
                    {friend && <span className="vc-psearch-friend">amigo</span>}
                    {RelationshipStore.isBlocked(person.id) && <span className="vc-psearch-blocked">bloqueado</span>}
                </div>
                <div className="vc-psearch-sub">
                    @{user.username}
                    {nicks.length > 0 && <>{pick(" · apodos: ", " · nicknames: ")}{nicks.slice(0, 3).join(", ")}</>}
                    {before.length > 0 && <>{pick(" · antes: ", " · before: ")}{before.slice(0, 3).join(", ")}</>}
                </div>
                <GuildIcons person={person} />
            </div>
            <div className="vc-psearch-actions" onClick={e => e.stopPropagation()}>
                <button onClick={() => openUserProfile(person.id).catch(() => { })}>Perfil</button>
                <button onClick={() => { onClose(); ChannelActionCreators.openPrivateChannel(person.id); }}>Mensaje</button>
                <button onClick={() => copyWithToast(person.id, pick("ID copiado", "ID copied"))}>ID</button>
            </div>
        </div>
    );
}

function SearchModal({ modalProps }: { modalProps: RenderModalProps; }) {
    const [query, setQuery] = useState("");
    const [active, setActive] = useState(0);
    const [asking, setAsking] = useState(false);
    const version = useMembersVersion();

    const people = useMemo(buildIndex, [version]);
    const results = useMemo(() => search(people, query), [people, query]);

    useEffect(() => setActive(0), [query]);

    useEffect(() => {
        const q = query.trim().replace(/^@/, "");
        if (q.length < 2) return setAsking(false);
        setAsking(true);
        const t = setTimeout(() => askServers(q), SERVER_SEARCH_DELAY);
        const done = setTimeout(() => setAsking(false), SERVER_SEARCH_DELAY + 2000);
        return () => { clearTimeout(t); clearTimeout(done); };
    }, [query]);

    const onKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === "ArrowDown") { e.preventDefault(); setActive(a => Math.min(a + 1, results.length - 1)); }
        else if (e.key === "ArrowUp") { e.preventDefault(); setActive(a => Math.max(a - 1, 0)); }
        else if (e.key === "Enter" && results[active]) openUserProfile(results[active].person.id).catch(() => { });
    };

    return (
        <Modal
            {...modalProps}
            size="md"
            title="Buscar personas"
            subtitle={pick(`En tus ${Object.keys(GuildStore.getGuilds()).length} servidores, tus amigos y bloqueados`, `In your ${Object.keys(GuildStore.getGuilds()).length} servers, friends and blocked people`)}
            input={
                <input
                    className="vc-psearch-input"
                    autoFocus
                    placeholder="Escribe un pedacito de su nombre…"
                    value={query}
                    onChange={e => setQuery(e.currentTarget.value)}
                    onKeyDown={onKeyDown}
                />
            }
        >
            <div className="vc-psearch-list">
                {!query.trim() && <div className="vc-psearch-empty">Nombre de usuario, nombre visible o apodo en algún servidor.</div>}
                {query.trim() && results.length === 0 && (
                    <div className="vc-psearch-empty">{asking ? "Buscando en tus servidores…" : "No encontré a nadie con ese nombre."}</div>
                )}
                {results.map(({ person, friend }, i) => (
                    <Row
                        key={person.id}
                        person={person}
                        friend={friend}
                        active={i === active}
                        onHover={() => setActive(i)}
                        onClose={modalProps.onClose}
                    />
                ))}
                {query.trim() && results.length > 0 && asking && <div className="vc-psearch-empty">Buscando más en tus servidores…</div>}
            </div>
        </Modal>
    );
}

let isOpen = false;
function openSearch() {
    if (isOpen) return;
    isOpen = true;
    openModal(
        props => <ErrorBoundary><SearchModal modalProps={props} /></ErrorBoundary>,
        { onCloseCallback: () => { isOpen = false; } }
    );
}

// ---------- Botón en la lista de servidores ----------

function SearchButton() {
    return (
        <Tooltip text="Buscar personas (Ctrl+Shift+B)" position="right">
            {props => (
                <div className="vc-psearch-btn-wrap">
                    <div {...props} className="vc-psearch-btn" onClick={openSearch} role="button" aria-label="Buscar personas">
                        <svg viewBox="0 0 24 24" width="22" height="22">
                            <path fill="currentColor" d="M10 3a7 7 0 0 1 5.6 11.2l4.6 4.6a1 1 0 0 1-1.4 1.4l-4.6-4.6A7 7 0 1 1 10 3Zm0 2a5 5 0 1 0 0 10 5 5 0 0 0 0-10Z" />
                        </svg>
                    </div>
                </div>
            )}
        </Tooltip>
    );
}

function onKey(e: KeyboardEvent) {
    if (e.ctrlKey && e.shiftKey && !e.altKey && e.code === "KeyB") {
        e.preventDefault();
        openSearch();
    }
}

export default definePlugin({
    name: "PeopleSearch",
    description: "Busca a cualquier persona de tus servidores escribiendo un pedacito de su nombre, y abre su perfil o un mensaje directo.",
    authors: [{ name: "cancercocaine", id: 1425095870399123662n }],
    dependencies: ["ServerListAPI"],

    renderButton: ErrorBoundary.wrap(SearchButton, { noop: true }),

    start() {
        addServerListElement(ServerListRenderPosition.Above, this.renderButton);
        document.addEventListener("keydown", onKey);
    },

    stop() {
        removeServerListElement(ServerListRenderPosition.Above, this.renderButton);
        document.removeEventListener("keydown", onKey);
    }
});
