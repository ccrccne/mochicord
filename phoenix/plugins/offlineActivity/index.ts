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
    edit: "Shows as offline, but edited a message {}",
    profile: "Shows as offline, but their picture or name changed {}. Discord may have told it late",
};
type Kind = keyof typeof DID;

interface Mark { kind: Kind; t: number; inCall: boolean; }

// Kept in memory only: it is about now, not a record of anybody.
const marks = new Map<string, Mark>();
// Picture and names of who is offline, to notice when they change.
const looks = new Map<string, string>();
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

/** Discord updates messages for other reasons too, such as a preview that loads. */
const justEdited = (when: unknown) => typeof when === "string" && Math.abs(Date.now() - Date.parse(when)) < MINUTE;

const lookOf = (user: Record<string, any>) => [user.username, "global_name" in user ? user.global_name : user.globalName, user.avatar].map(part => part ?? "").join("\n");

/** The first time is only to know what they look like. It also comes when Discord is late to tell, so it is the weakest sign. */
function seeLook(user: Record<string, any> | undefined) {
    if (!user?.id || !user.username || user.bot || !isOffline(user.id)) return;
    const [old, now] = [looks.get(user.id), lookOf(user)];
    looks.set(user.id, now);
    const mark = marks.get(user.id);
    if (old !== undefined && old !== now && (!mark || mark.kind === "profile" || isOver(mark))) note(user.id, "profile");
}

function seeFriends() {
    for (const { id, user } of RelationshipStore.getFriends()) seeLook(user ?? UserStore.getUser(id));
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

const short = (mark: Mark) => mark.inCall ? t("in a call") : t(mark.kind === "profile" ? "possibly active {}" : "active {}", ago(mark));
const full = (mark: Mark) => mark.inCall ? t("Shows as offline, but is in a call now") : t(DID[mark.kind], ago(mark));

definePlugin({
    name: "OfflineActivity",
    description: "Shows next to the name when someone who appears offline writes, types, edits, reacts, joins a call or changes their picture or name. Someone invisible who does nothing can't be told apart.",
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
        MESSAGE_UPDATE(message) {
            if (!message.webhook_id && !message.author?.bot && justEdited(message.edited_timestamp)) note(message.author?.id, "edit");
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
            if (!id) return;
            if (data.status === "offline") return seeLook(data.user?.username ? data.user : UserStore.getUser(id));
            looks.delete(id);
            if (forget(id) && settings.store.messages) refreshMessageDecorations();
        },
        GUILD_MEMBER_UPDATE: data => seeLook(data.user),
        USER_UPDATE: data => seeLook(data),
        // Another account, or a new connection: what was known is from before.
        READY() {
            marks.clear();
            looks.clear();
        },
        READY_SUPPLEMENTAL: seeFriends,
    },

    start() {
        seeFriends();
        timer = setInterval(tidy, MINUTE);
    },

    stop() {
        clearInterval(timer);
        marks.clear();
        looks.clear();
    },
});
