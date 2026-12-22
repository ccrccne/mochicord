/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { UserStore, VoiceStateStore } from "@api/Stores";
import { t } from "@utils/i18n";
import { openModal } from "@utils/modal";
import { channelName, userNames } from "@utils/places";
import { nameIn } from "@utils/people";
import definePlugin from "@utils/types";

const MAX_ENTRIES = 300;
const QUICK_VISIT = 15_000;

interface Entry { id: string; name: string; join: number; leave: number | null; }

// Kept in memory only: it is about the call you are in now.
let entries: Entry[] = [];
const inside = new Set<string>();
let current: { id: string; guildId: string | null; } | undefined;
let modal: Equicord.CustomModalHandle | undefined;

const myId = () => UserStore.getCurrentUser()?.id as string | undefined;

function setCall(channelId: string | null | undefined, guildId: string | null | undefined) {
    if ((channelId ?? undefined) === current?.id) return;
    entries = [];
    inside.clear();
    current = channelId ? { id: channelId, guildId: guildId ?? null } : undefined;
    if (current) {
        for (const state of VoiceStateStore.getVoiceStatesForChannel(current.id)) {
            if (state.user_id !== myId()) inside.add(state.user_id);
        }
    }
    redraw();
}

const clock = (time: number) => {
    const date = new Date(time);
    return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
};

function summary(): string {
    const left = entries.filter(entry => entry.leave !== null).length;
    return t("{} came in · {} left", entries.length, left);
}

function row(entry: Entry): Equicord.UiNode {
    const quick = entry.leave !== null && entry.leave - entry.join < QUICK_VISIT;
    return {
        type: "row", gap: 10, padding: 6, radius: 8, hover: true,
        children: [
            { type: "avatar", userId: entry.id, name: entry.name, size: 24 },
            { type: "text", text: entry.name, weight: 600, flexGrow: 1 },
            ...quick ? [{ type: "badge" as const, text: t("quick visit"), color: "warn" }] : [],
            { type: "text", text: `${clock(entry.join)} → ${entry.leave === null ? t("now") : clock(entry.leave)}`, size: 12, color: "muted" },
        ],
    };
}

const body = (): Equicord.UiNode => ({
    type: "stack", gap: 10,
    children: [
        { type: "text", text: current ? `${channelName(current.id, current.guildId)} · ${summary()}` : t("You are not in a call."), size: 13, color: "muted" },
        entries.length
            ? { type: "scroll", id: "entries", maxHeight: 420, gap: 2, children: [...entries].reverse().map(row) }
            : { type: "text", text: t("Nobody has come in yet."), color: "muted" },
    ],
});

function redraw() {
    modal?.update({ body: body() });
}

function openWindow() {
    modal?.close();
    const opened = openModal({
        title: t("Call history"),
        size: "md",
        body: body(),
        footer: [{ id: "close", label: "Close", variant: "secondary", action: "__eq_close__" }],
        onClose() {
            if (modal === opened) modal = undefined;
        },
    });
    modal = opened;
}

definePlugin({
    name: "VoiceLog",
    description: "Keeps who comes in and out of the call you are in, with the time, to see who joins for a second and leaves.",
    authors: [{ name: "ccrccne" }],
    tags: ["Voice", "Utility"],

    headerBarButton: {
        icon: "icons/VoiceNormal.svg",
        render: () => current ? { icon: "icons/VoiceNormal.svg", tooltip: `${t("Call history")} · ${summary()}`, onClick: openWindow } : null,
    },

    gateway: {
        VOICE_STATE_UPDATE(state) {
            const id: string | undefined = state?.user_id;
            if (!id) return;
            if (id === myId()) return setCall(state.channel_id, state.guild_id);
            if (!current) return;
            const was = inside.has(id);
            const is = state.channel_id === current.id;
            if (is && !was) {
                inside.add(id);
                const name = state.member?.nick || (current.guildId ? nameIn(current.guildId, id) : userNames(id)[0]) || t("Someone");
                entries.push({ id, name, join: Date.now(), leave: null });
                if (entries.length > MAX_ENTRIES) entries.shift();
            } else if (!is && was) {
                inside.delete(id);
                const open = entries.findLast(entry => entry.id === id && entry.leave === null);
                if (open) open.leave = Date.now();
            } else return;
            redraw();
        },
    },

    start() {
        const me = myId();
        const state = me ? VoiceStateStore.getVoiceStateForUser(me) : undefined;
        setCall(state?.channel_id, state?.guild_id);
    },

    stop() {
        modal?.close();
        modal = undefined;
        entries = [];
        inside.clear();
        current = undefined;
    },
});
