/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { refreshMemberListDecorators } from "@api/MemberListDecorators";
import { refreshMessageDecorations } from "@api/MessageDecorations";
import { definePluginSettings } from "@api/Settings";
import { PresenceStore, RelationshipStore, UserStore } from "@api/Stores";
import { t } from "@utils/i18n";
import definePlugin, { OptionType } from "@utils/types";

const MINUTE = 60_000;
const FRIEND = 1;

const DID = {
    message: "Shows as offline, but wrote a message {}",
    typing: "Shows as offline, but was typing {}",
    reaction: "Shows as offline, but reacted to a message {}",
    call: "Shows as offline, but was in a call {}",
};
type Kind = keyof typeof DID;

interface Mark { kind: Kind; t: number; inCall: boolean; }

// Kept in memory only: it is about now, not a record of anybody.
const marks = new Map<string, Mark>();
let timer: ReturnType<typeof setInterval> | undefined;

const settings = definePluginSettings({
    minutes: {
        type: OptionType.SELECT,
        description: "How long the mark stays after the last thing they did",
        options: [
            { label: "5 minutes", value: 5 },
            { label: "10 minutes", value: 10, default: true },
            { label: "30 minutes", value: 30 },
        ],
        onChange: () => tidy(),
    },
    messages: {
        type: OptionType.BOOLEAN,
        description: "Show the mark in messages too",
        default: true,
        onChange: () => refreshMessageDecorations(),
    },
});

/** Discord only tells who goes offline and who is a friend. About everybody else, not knowing is not being offline. */
function isOffline(id: string): boolean {
    const status = PresenceStore.getPresence(id)?.status;
    return status ? status === "offline" : RelationshipStore.getRelationship(id)?.type === FRIEND;
}

const isOver = (mark: Mark) => !mark.inCall && Date.now() - mark.t >= Number(settings.store.minutes) * MINUTE;

function note(id: string | undefined, kind: Kind, inCall = false) {
    if (!id || !isOffline(id)) return;
    const user = UserStore.getUser(id);
    if (user?.bot || id === UserStore.getCurrentUser()?.id) return;
    const old = marks.get(id);
    marks.set(id, { kind, t: Date.now(), inCall: inCall || kind !== "call" && !!old?.inCall });
    refreshMemberListDecorators(id);
    if (!old && settings.store.messages) refreshMessageDecorations();
}

function forget(id: string) {
    if (!marks.delete(id)) return false;
    refreshMemberListDecorators(id);
    return true;
}

function tidy() {
    if (!marks.size) return;
    // What stays says how long ago it was, so it is drawn again too.
    for (const [id, mark] of marks) if (isOver(mark) || !isOffline(id)) forget(id);
        else refreshMemberListDecorators(id);
    if (settings.store.messages) refreshMessageDecorations();
}

function markOf(id: string | undefined): Mark | undefined {
    const mark = id ? marks.get(id) : undefined;
    return mark && !isOver(mark) && isOffline(id!) ? mark : undefined;
}

function ago(mark: Mark): string {
    const minutes = mark.inCall ? 0 : Math.floor((Date.now() - mark.t) / MINUTE);
    return minutes < 1 ? t("a moment ago") : t("{} min ago", minutes);
}

const short = (mark: Mark) => mark.inCall ? t("in a call") : t("active {}", ago(mark));
const full = (mark: Mark) => mark.inCall ? t("Shows as offline, but is in a call now") : t(DID[mark.kind], ago(mark));

definePlugin({
    name: "OfflineActivity",
    description: "Shows next to the name when someone who appears offline writes, types, reacts or joins a call. Someone invisible who does nothing can't be told apart.",
    authors: [{ name: "ccrccne" }],
    tags: ["Friends", "Utility"],
    settings,

    renderMemberListDecorator({ user }) {
        const mark = markOf(user?.id);
        return mark && { text: short(mark), tooltip: full(mark) };
    },

    renderMessageDecoration({ message }) {
        const mark = settings.store.messages ? markOf(message.author?.id) : undefined;
        return mark && { type: "text", text: short(mark), size: 11, color: "positive" };
    },

    gateway: {
        MESSAGE_CREATE(message) {
            if (!message.webhook_id && !message.author?.bot) note(message.author?.id, "message");
        },
        TYPING_START: data => note(data.user_id, "typing"),
        MESSAGE_REACTION_ADD: data => note(data.user_id, "reaction"),
        VOICE_STATE_UPDATE(state) {
            if (state.channel_id) return note(state.user_id, "call", true);
            const mark = marks.get(state.user_id);
            if (!mark?.inCall) return;
            mark.inCall = false;
            note(state.user_id, "call");
        },
        PRESENCE_UPDATE(data) {
            const id = data.user?.id;
            if (id && data.status !== "offline" && forget(id) && settings.store.messages) refreshMessageDecorations();
        },
        // Another account, or a new connection: what was known is from before.
        READY: () => marks.clear(),
    },

    start() {
        timer = setInterval(tidy, MINUTE);
    },

    stop() {
        clearInterval(timer);
        marks.clear();
    },
});
