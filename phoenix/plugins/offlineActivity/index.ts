/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { PresenceStore, RelationshipStore, UserStore } from "@api/Stores";
import { t } from "@utils/i18n";
import definePlugin, { OptionType } from "@utils/types";

const MINUTE = 60_000;
const FRIEND = 1;

const DID = {
    message: "Wrote a message {}",
    typing: "Was typing {}",
    reaction: "Reacted to a message {}",
    call: "Was in a call {}",
    edit: "Edited a message {}",
    profile: "Changed their picture or name {}. Discord may have told it late",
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
        description: "How long it stays in the profile after the last thing they did",
        options: [
            { label: "5 minutes", value: 5 },
            { label: "10 minutes", value: 10, default: true },
            { label: "30 minutes", value: 30 },
        ],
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

function tidy() {
    for (const [id, mark] of marks) if (isOver(mark) || !isOffline(id)) marks.delete(id);
}

function ago(mark: Mark): string {
    const minutes = Math.floor((Date.now() - mark.t) / MINUTE);
    return minutes < 1 ? t("a moment ago") : t("{} min ago", minutes);
}

definePlugin({
    name: "OfflineActivity",
    description: "Shows in the profile when someone who appears offline writes, types, edits, reacts, joins a call or changes their picture or name. Someone invisible who does nothing can't be told apart.",
    authors: [{ name: "ccrccne" }],
    tags: ["Friends", "Utility"],
    settings,

    renderProfileSection: {
        render({ userId }) {
            const mark = marks.get(userId);
            if (!mark || isOver(mark) || !isOffline(userId)) return null;
            return {
                type: "stack",
                gap: 4,
                children: [
                    { type: "text", text: t("Active while offline"), size: 12, weight: 600 },
                    { type: "text", text: mark.inCall ? t("In a call now") : t(DID[mark.kind], ago(mark)), size: 14 },
                ],
            };
        },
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
            marks.delete(id);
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
