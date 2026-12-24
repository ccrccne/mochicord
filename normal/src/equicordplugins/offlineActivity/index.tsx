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
} as const;
type Kind = keyof typeof DID;

interface Mark { kind: Kind; t: number; inCall: boolean; }

// Kept in memory only: it is about now, not a record of anybody.
const marks = new Map<string, Mark>();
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
    return (
        <Tooltip text={full}>
            {tooltipProps => (
                <span {...tooltipProps} style={{ fontSize: "11px", marginLeft: 6, whiteSpace: "nowrap", color: "var(--status-positive)" }}>
                    {mark.inCall ? pick("en llamada", "in a call") : pick("activo ", "active ") + ago(mark)}
                </span>
            )}
        </Tooltip>
    );
}

export default definePlugin({
    name: "OfflineActivity",
    description: "Shows next to the name when someone who appears offline writes, types, reacts or joins a call. Someone invisible who does nothing can't be told apart.",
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
                } else {
                    wentOffline.delete(user.id);
                    marks.delete(user.id);
                }
            }
        },
        CONNECTION_OPEN() {
            marks.clear();
            wentOffline.clear();
        },
    },

    start() {
        timer = setInterval(tidy, MINUTE);
    },

    stop() {
        clearInterval(timer);
        marks.clear();
        wentOffline.clear();
    },
});
