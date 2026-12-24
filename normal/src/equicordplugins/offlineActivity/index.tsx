/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { useForceUpdater } from "@utils/react";
import definePlugin, { OptionType } from "@utils/types";
import { PresenceStore, RelationshipStore, Tooltip, useEffect, UserStore, useStateFromStores } from "@webpack/common";

import { pick } from "../../mochicord/i18n";

const MINUTE = 60_000;

const DID = {
    message: ["escribió un mensaje", "wrote a message"],
    typing: ["estaba escribiendo", "was typing"],
    reaction: ["reaccionó a un mensaje", "reacted to a message"],
    call: ["estaba en una llamada", "was in a call"],
    edit: ["editó un mensaje", "edited a message"],
    profile: ["cambió su foto o nombre", "changed their picture or name"],
} as const;
type Kind = keyof typeof DID;

interface Mark { kind: Kind; t: number; inCall: boolean; }

// Kept in memory only: it is about now, not a record of anybody.
const marks = new Map<string, Mark>();
// Picture and names of who is offline, to notice when they change.
const looks = new Map<string, string>();
// Discord forgets who goes offline, so for people who are not friends not knowing looks the same.
const wentOffline = new Set<string>();
const drawn = new Map<string, Set<() => void>>();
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
        onChange: () => tidy(),
    },
});

const redraw = (id: string) => drawn.get(id)?.forEach(update => update());

const isOffline = (id: string) =>
    PresenceStore.getStatus(id) === "offline" && (RelationshipStore.isFriend(id) || wentOffline.has(id));

const isOver = (mark: Mark) => !mark.inCall && Date.now() - mark.t >= settings.store.minutes * MINUTE;

function note(id: string | undefined, kind: Kind, inCall = false) {
    if (!id || !isOffline(id) || id === UserStore.getCurrentUser()?.id || UserStore.getUser(id)?.bot) return;
    const old = marks.get(id);
    marks.set(id, { kind, t: Date.now(), inCall: inCall || kind !== "call" && !!old?.inCall });
    redraw(id);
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
    for (const id of RelationshipStore.getFriendIDs?.() ?? []) seeLook(UserStore.getUser(id));
}

function tidy() {
    for (const [id, mark] of marks) if (isOver(mark) || !isOffline(id)) marks.delete(id);
    for (const id of drawn.keys()) redraw(id);
}

function ago(mark: Mark) {
    const minutes = Math.floor((Date.now() - mark.t) / MINUTE);
    return minutes < 1 ? pick("hace un momento", "a moment ago") : pick(`hace ${minutes} min`, `${minutes} min ago`);
}

function OfflineActivity({ userId, inMessage }: { userId: string; inMessage?: boolean; }) {
    const update = useForceUpdater();
    const status = useStateFromStores([PresenceStore], () => PresenceStore.getStatus(userId));
    useEffect(() => {
        const all = drawn.get(userId) ?? new Set();
        drawn.set(userId, all.add(update));
        return () => {
            all.delete(update);
            if (!all.size && drawn.get(userId) === all) drawn.delete(userId);
        };
    }, [userId]);

    const mark = marks.get(userId);
    if (status !== "offline" || !mark || isOver(mark) || inMessage && !settings.store.messages) return null;

    const [spanish, english] = DID[mark.kind];
    const full = mark.inCall
        ? pick("Aparece desconectado, pero está en una llamada ahora", "Shows as offline, but is in a call now")
        : pick(`Aparece desconectado, pero ${spanish} ${ago(mark)}`, `Shows as offline, but ${english} ${ago(mark)}`);
    const late = mark.kind === "profile" ? pick(". Discord pudo avisarlo tarde", ". Discord may have told it late") : "";
    return (
        <Tooltip text={full + late}>
            {tooltipProps => (
                <span {...tooltipProps} style={{ fontSize: "11px", marginLeft: 6, whiteSpace: "nowrap", color: "var(--status-positive)" }}>
                    {mark.inCall ? pick("en llamada", "in a call") : (mark.kind === "profile" ? pick("posiblemente activo ", "possibly active ") : pick("activo ", "active ")) + ago(mark)}
                </span>
            )}
        </Tooltip>
    );
}

export default definePlugin({
    name: "OfflineActivity",
    description: "Shows next to the name when someone who appears offline writes, types, edits, reacts, joins a call or changes their picture or name. Someone invisible who does nothing can't be told apart.",
    authors: [{ name: "cancercocaine", id: 1425095870399123662n }],
    settings,

    renderMemberListDecorator: ({ user }) =>
        user ? <OfflineActivity userId={user.id} /> : null,

    renderMessageDecoration: ({ message }) =>
        message?.author ? <OfflineActivity userId={message.author.id} inMessage /> : null,

    flux: {
        MESSAGE_CREATE({ message, optimistic }: any) {
            if (!optimistic && !message?.webhook_id && !message?.author?.bot) note(message?.author?.id, "message");
        },
        MESSAGE_UPDATE({ message }: any) {
            if (!message?.webhook_id && !message?.author?.bot && justEdited(message?.edited_timestamp)) note(message.author?.id, "edit");
        },
        TYPING_START({ userId }: any) { note(userId, "typing"); },
        MESSAGE_REACTION_ADD({ userId, optimistic }: any) { if (!optimistic) note(userId, "reaction"); },
        VOICE_STATE_UPDATES({ voiceStates }: any) {
            for (const { userId, channelId } of voiceStates ?? []) {
                if (channelId) {
                    note(userId, "call", true);
                    continue;
                }
                const mark = marks.get(userId);
                if (!mark?.inCall) continue;
                mark.inCall = false;
                note(userId, "call");
            }
        },
        PRESENCE_UPDATES({ updates }: any) {
            for (const { user, status } of updates ?? []) {
                if (!user?.id) continue;
                if (status === "offline") {
                    wentOffline.add(user.id);
                    seeLook(user.username ? user : UserStore.getUser(user.id));
                } else {
                    wentOffline.delete(user.id);
                    looks.delete(user.id);
                    marks.delete(user.id);
                }
            }
        },
        GUILD_MEMBER_UPDATE({ user }: any) { seeLook(user); },
        USER_UPDATE({ user }: any) { seeLook(user); },
        CONNECTION_OPEN() {
            marks.clear();
            looks.clear();
            wentOffline.clear();
            seeFriends();
        },
    },

    start() {
        seeFriends();
        timer = setInterval(tidy, MINUTE);
    },

    stop() {
        clearInterval(timer);
        marks.clear();
        looks.clear();
        wentOffline.clear();
    },
});
