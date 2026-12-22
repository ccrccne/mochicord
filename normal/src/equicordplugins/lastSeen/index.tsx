/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";
import definePlugin from "@utils/types";
import { FluxDispatcher, PresenceStore, Tooltip, useStateFromStores } from "@webpack/common";

import { pick, tr } from "../../mochicord/i18n";

const STORE_KEY = "LastSeen_v1";
const SAVE_EVERY = 15_000;
const KEEP_MS = 180 * 24 * 3600_000;

interface Seen { t: number; p: string; }

let seen: Record<string, Seen> = {};
const prev: Record<string, { status: string; platform: string; }> = {};
let saveTimer: ReturnType<typeof setTimeout> | undefined;

// Se espera al primer cambio, no al último: con mucha gente conectándose, si no, nunca se guardaría.
function save() {
    saveTimer ??= setTimeout(() => {
        saveTimer = undefined;
        DataStore.set(STORE_KEY, seen);
    }, SAVE_EVERY);
}

/** Quita a quien no se ve desde hace mucho, para que la lista no crezca sin fin. */
function prune(all: Record<string, Seen>) {
    const limit = Date.now() - KEEP_MS;
    for (const id in all) if (all[id].t < limit) delete all[id];
    return all;
}

function platformOf(clientStatus?: Record<string, string>) {
    if (!clientStatus) return "";
    if (clientStatus.mobile) return "móvil";
    if (clientStatus.desktop) return "escritorio";
    if (clientStatus.web) return "web";
    return "";
}

function ago(t: number) {
    const s = Math.floor((Date.now() - t) / 1000);
    if (s < 60) return pick("hace un momento", "a moment ago");
    const m = Math.floor(s / 60);
    if (m < 60) return pick(`hace ${m} min`, `${m} min ago`);
    const h = Math.floor(m / 60);
    if (h < 24) return pick(`hace ${h} h`, `${h} h ago`);
    const d = Math.floor(h / 24);
    return pick(`hace ${d} d`, `${d} d ago`);
}

function onPresence({ updates }: { updates: any[]; }) {
    for (const u of updates) {
        const id = u.user?.id;
        if (!id) continue;
        const status: string = u.status;
        const old = prev[id];
        if (status === "offline" && old && old.status !== "offline") {
            seen[id] = { t: Date.now(), p: old.platform };
            save();
        }
        prev[id] = {
            status,
            platform: platformOf(u.clientStatus) || old?.platform || ""
        };
    }
}

function LastSeen({ userId, compact }: { userId: string; compact?: boolean; }) {
    const status = useStateFromStores([PresenceStore], () => PresenceStore.getStatus(userId));
    const entry = seen[userId];
    if (status !== "offline" || !entry) return null;

    const full = new Date(entry.t).toLocaleString();
    const text = compact ? ago(entry.t) : pick("últ. vez ", "last seen ") + ago(entry.t);

    return (
        <Tooltip text={`${pick("Última vez visto:", "Last seen:")} ${full}${entry.p ? ` (${tr(entry.p)})` : ""}`}>
            {tooltipProps => (
                <span
                    {...tooltipProps}
                    style={{ fontSize: "11px", opacity: 0.6, marginLeft: 6, whiteSpace: "nowrap" }}
                >
                    {text}
                </span>
            )}
        </Tooltip>
    );
}

export default definePlugin({
    name: "LastSeen",
    description: "Muestra la última vez que viste conectado a alguien. Solo registra mientras Discord está abierto.",
    authors: [{ name: "cancercocaine", id: 1425095870399123662n }],

    renderMemberListDecorator: ({ user }) =>
        user ? <LastSeen userId={user.id} compact /> : null,

    renderMessageDecoration: ({ message }) =>
        message?.author ? <LastSeen userId={message.author.id} /> : null,

    async start() {
        seen = prune((await DataStore.get<Record<string, Seen>>(STORE_KEY)) ?? {});
        FluxDispatcher.subscribe("PRESENCE_UPDATES", onPresence);
    },

    stop() {
        FluxDispatcher.unsubscribe("PRESENCE_UPDATES", onPresence);
        clearTimeout(saveTimer);
        saveTimer = undefined;
        DataStore.set(STORE_KEY, seen);
    }
});
