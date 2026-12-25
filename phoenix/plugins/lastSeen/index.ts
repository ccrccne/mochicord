/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";
import { refreshMemberListDecorators } from "@api/MemberListDecorators";
import { refreshMessageDecorations } from "@api/MessageDecorations";
import { PresenceStore } from "@api/Stores";
import { t } from "@utils/i18n";
import { formatDate } from "@utils/places";
import definePlugin from "@utils/types";

const STORE_KEY = "LastSeen_v1";

interface Seen { t: number; p: string; }
interface Online { status: string; platform: string; }

let seen: Record<string, Seen> = {};
const online = new Map<string, Online>();
let loaded = false;
let saveTimer: number | undefined;
let minute: number | undefined;

const save = () => DataStore.set(STORE_KEY, seen);

function saveSoon() {
    saveTimer ??= setTimeout(() => {
        saveTimer = undefined;
        if (loaded) void save();
    }, 15_000);
}

function platformOf(client: Record<string, string> | undefined): string {
    if (client?.mobile) return "mobile";
    if (client?.desktop) return "desktop";
    return client?.web ? "web" : "";
}

function ago(time: number): string {
    const minutes = Math.floor((Date.now() - time) / 60_000);
    if (minutes < 1) return t("a moment ago");
    if (minutes < 60) return t("{} min ago", minutes);
    const hours = Math.floor(minutes / 60);
    return hours < 24 ? t("{} h ago", hours) : t("{} d ago", Math.floor(hours / 24));
}

function refresh(id: string) {
    refreshMemberListDecorators(id);
    refreshMessageDecorations(id);
}

function presence(data: Record<string, any> | undefined) {
    const id: string | undefined = data?.user?.id ?? data?.user_id;
    if (!id || typeof data?.status !== "string") return;
    const old = online.get(id);
    if (data.status !== "offline") {
        online.set(id, { status: data.status, platform: platformOf(data.client_status) || old?.platform || "" });
        if (!old) refresh(id);
        return;
    }
    online.delete(id);
    if (!old) return;
    seen[id] = { t: Date.now(), p: old.platform };
    saveSoon();
    refresh(id);
}

function everyone(data: Record<string, any> | undefined) {
    const { friends = [], guilds = [] } = data?.merged_presences ?? {};
    for (const entry of [...friends, ...guilds.flat(), ...data?.presences ?? []]) presence(entry);
}

function lastSeen(userId: string | undefined): Seen | undefined {
    if (!userId || online.has(userId)) return undefined;
    const status = PresenceStore.getPresence(userId)?.status;
    return !status || status === "offline" ? seen[userId] : undefined;
}

definePlugin({
    name: "LastSeen",
    description: "Shows the last time you saw someone online. It only notes it while Discord is open.",
    authors: [{ name: "ccrccne" }],
    tags: ["Friends", "Utility"],

    renderMemberListDecorator({ user }) {
        const entry = lastSeen(user?.id);
        return entry && {
            text: ago(entry.t),
            tooltip: `${t("Last seen: {}", formatDate(entry.t))}${entry.p ? ` (${t(entry.p)})` : ""}`,
        };
    },

    renderMessageDecoration({ message }) {
        const entry = lastSeen(message.author?.id);
        return entry && { type: "text", text: t("last seen {}", ago(entry.t)), size: 11, color: "muted" };
    },

    gateway: {
        READY: everyone,
        READY_SUPPLEMENTAL: everyone,
        PRESENCE_UPDATE: presence,
        GUILD_MEMBER_LIST_UPDATE({ ops }) {
            for (const op of ops ?? []) {
                for (const item of op.items ?? [op.item]) presence(item?.member?.presence);
            }
        },
    },

    async start() {
        const saved = await DataStore.get<Record<string, Seen>>(STORE_KEY);
        seen = { ...saved, ...seen };
        // Whoever has not been seen for half a year is dropped, so the list does not grow forever.
        const limit = Date.now() - 180 * 24 * 3600_000;
        for (const id of Object.keys(seen)) if (seen[id].t < limit) delete seen[id];
        loaded = true;
        refreshMemberListDecorators();
        // The chat keeps its text until it is asked for again.
        minute = setInterval(() => refreshMessageDecorations(), 60_000);
    },

    stop() {
        clearTimeout(saveTimer);
        clearInterval(minute);
        saveTimer = undefined;
        if (loaded) void save();
        loaded = false;
        online.clear();
    },
});
