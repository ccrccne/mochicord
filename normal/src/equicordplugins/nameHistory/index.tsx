/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./styles.css";

import { NavContextMenuPatchCallback } from "@api/ContextMenu";
import * as DataStore from "@api/DataStore";
import ErrorBoundary from "@components/ErrorBoundary";
import definePlugin from "@utils/types";
import { RenderModalProps, User } from "@vencord/discord-types";
import { GuildMemberStore, GuildStore, Menu, Modal, openModal, UserStore } from "@webpack/common";

import { pick } from "../../mochicord/i18n";
import { Change, createTracker, fromRaw } from "./tracker";

const STORE_KEY = "NameHistory_v1";
const SAVE_EVERY = 15_000;

let loaded = false;
let saveTimer: ReturnType<typeof setTimeout> | undefined;

const tracker = createTracker(() => {
    saveTimer ??= setTimeout(() => {
        saveTimer = undefined;
        DataStore.set(STORE_KEY, tracker.getData());
    }, SAVE_EVERY);
});

// Phoenix lo guarda en partes, y así llega en una copia de seguridad hecha allí.
async function read() {
    const whole = await DataStore.get(STORE_KEY) ?? {};
    const keys = (await DataStore.keys()).filter(key => typeof key === "string" && key.startsWith("NameHistory_v2:"));
    if (!keys.length) return whole;
    Object.assign(whole, ...await DataStore.getMany(keys));
    await DataStore.set(STORE_KEY, whole);
    await DataStore.delMany(keys);
    return whole;
}

const seeRaw = (user: any) => {
    const u = fromRaw(user);
    if (u) tracker.seeUser(u);
};

const seeMember = (guildId: string, member: any) => {
    const user = member?.user;
    if (!user?.id || user.bot) return;
    seeRaw(user);
    if ("nick" in member) tracker.seeNick(guildId, user.id, member.nick ?? null);
};

// Revisa a todos los que Discord ya tiene cargados. Así también se notan los cambios
// que pasaron mientras Discord estaba cerrado.
function scanStores() {
    if (!loaded) return;
    for (const user of Object.values(UserStore.getUsers?.() ?? {})) seeRaw(user);

    const all = GuildMemberStore.getMutableAllGuildsAndMembers?.() ?? {};
    for (const [guildId, members] of Object.entries(all)) {
        for (const [userId, member] of Object.entries(members as Record<string, any>)) {
            if (UserStore.getUser(userId)?.bot) continue;
            tracker.seeNick(guildId, userId, member?.nick ?? null);
        }
    }
}

// ---------- Ventana con el historial ----------

const KIND_LABEL = {
    username: "Usuario",
    globalName: "Nombre visible",
    nick: "Apodo",
    avatar: "Foto"
};

const avatarURL = (id: string, hash: string | null) => hash
    ? `https://cdn.discordapp.com/avatars/${id}/${hash}.${hash.startsWith("a_") ? "gif" : "png"}?size=64`
    : "https://cdn.discordapp.com/embed/avatars/0.png";

const fmt = (t: number) => new Date(t).toLocaleString([], { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

function Value({ v, kind }: { v: string | null; kind: Change["kind"]; }) {
    if (v === null) return <span className="vc-namehist-none">(nada)</span>;
    return <span className="vc-namehist-value">{kind === "username" ? "@" + v : v}</span>;
}

function ChangeRow({ userId, c }: { userId: string; c: Change; }) {
    const guild = c.guildId ? GuildStore.getGuild(c.guildId) : null;
    return (
        <div className="vc-namehist-row">
            <div className="vc-namehist-kind">
                {KIND_LABEL[c.kind]}
                {c.kind === "nick" && <span className="vc-namehist-guild">{pick(" en ", " in ")}{guild?.name ?? pick("un servidor que ya no tienes", "a server you left")}</span>}
            </div>
            <div className="vc-namehist-change">
                {c.kind === "avatar"
                    ? <>
                        <img className="vc-namehist-avatar" src={avatarURL(userId, c.old)} alt="" />
                        <span className="vc-namehist-arrow">→</span>
                        <img className="vc-namehist-avatar" src={avatarURL(userId, c.new)} alt="" />
                    </>
                    : <>
                        <Value v={c.old} kind={c.kind} />
                        <span className="vc-namehist-arrow">→</span>
                        <Value v={c.new} kind={c.kind} />
                    </>}
            </div>
            <div className="vc-namehist-time">{fmt(c.t)}</div>
        </div>
    );
}

function HistoryModal({ user, modalProps }: { user: User; modalProps: RenderModalProps; }) {
    const r = tracker.get(user.id);
    const changes = r ? [...r.h].reverse() : [];
    const past = tracker.pastNames(user.id);

    return (
        <Modal
            {...modalProps}
            size="md"
            title="Historial de nombres"
            subtitle={`${(user as any).globalName ?? user.username} · @${user.username}`}
        >
            <div className="vc-namehist-list">
                {past.length > 0 && (
                    <div className="vc-namehist-past">
                        <b>También se llamó:</b> {past.join(", ")}
                    </div>
                )}
                {changes.length === 0 && (
                    <div className="vc-namehist-empty">
                        {r
                            ? pick(`Todavía no ha cambiado nada desde que lo empecé a vigilar (${fmt(r.f)}).`, `Nothing has changed since it was first seen (${fmt(r.f)}).`)
                            : "Todavía no tengo datos de esta persona. Se guardarán desde ahora."}
                    </div>
                )}
                {changes.map((c, i) => <ChangeRow key={i} userId={user.id} c={c} />)}
            </div>
        </Modal>
    );
}

function openHistory(user: User) {
    openModal(props => <ErrorBoundary><HistoryModal user={user} modalProps={props} /></ErrorBoundary>);
}

const userContext: NavContextMenuPatchCallback = (children, { user }: { user?: User; }) => {
    if (!user || user.bot) return;
    const count = tracker.get(user.id)?.h.length ?? 0;
    children.push(
        <Menu.MenuItem
            id="vc-name-history"
            label={pick("Historial de nombres", "Name history") + (count ? ` (${count})` : "")}
            action={() => openHistory(user)}
        />
    );
};

export default definePlugin({
    name: "NameHistory",
    description: "Guarda los cambios de nombre de usuario, nombre visible, apodos y foto de la gente. Clic derecho en alguien → Historial de nombres.",
    authors: [{ name: "cancercocaine", id: 1425095870399123662n }],

    contextMenus: {
        "user-context": userContext
    },

    // Para que otros plugins (PeopleSearch) puedan buscar por nombres antiguos.
    pastNames: (id: string) => tracker.pastNames(id),

    flux: {
        CONNECTION_OPEN() { setTimeout(scanStores, 5000); },

        MESSAGE_CREATE({ message, guildId }: any) {
            if (!loaded || !message?.author) return;
            seeRaw(message.author);
            if (guildId && message.member) seeMember(guildId, { ...message.member, user: message.author });
        },

        LOAD_MESSAGES_SUCCESS({ messages }: any) {
            if (!loaded) return;
            for (const m of messages ?? []) seeRaw(m.author);
        },

        GUILD_MEMBER_ADD(e: any) { if (loaded) seeMember(e.guildId, e); },
        GUILD_MEMBER_UPDATE(e: any) { if (loaded) seeMember(e.guildId, e); },

        GUILD_MEMBERS_CHUNK_BATCH({ chunks }: any) {
            if (!loaded) return;
            for (const chunk of chunks ?? []) {
                for (const m of chunk.members ?? []) seeMember(chunk.guildId, m);
            }
        },

        GUILD_MEMBER_LIST_UPDATE({ guildId, ops }: any) {
            if (!loaded) return;
            for (const op of ops ?? []) {
                for (const item of op.items ?? (op.item ? [op.item] : [])) {
                    if (item?.member) seeMember(guildId, item.member);
                }
            }
        },

        PRESENCE_UPDATES({ updates }: any) {
            if (!loaded) return;
            for (const u of updates ?? []) seeRaw(u.user);
        },

        USER_UPDATE({ user }: any) { if (loaded) seeRaw(user); },
        RELATIONSHIP_ADD({ relationship }: any) { if (loaded) seeRaw(relationship?.user); },
        RELATIONSHIP_UPDATE({ relationship }: any) { if (loaded) seeRaw(relationship?.user); },
        USER_PROFILE_FETCH_SUCCESS({ user }: any) { if (loaded) seeRaw(user); }
    },

    async start() {
        tracker.setData(await read());
        loaded = true;
        scanStores();
    },

    stop() {
        loaded = false;
        clearTimeout(saveTimer);
        saveTimer = undefined;
        DataStore.set(STORE_KEY, tracker.getData());
    }
});
