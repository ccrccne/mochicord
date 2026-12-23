/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { UserStore } from "@api/Stores";
import { EquicordDevs } from "@utils/constants";
import { t } from "@utils/i18n";
import { openModal } from "@utils/modal";
import { nameIn } from "@utils/people";
import { formatDate } from "@utils/places";
import definePlugin from "@utils/types";

interface Reaction {
    channel_id: string;
    message_id: string;
    user_id: string;
    guild_id?: string;
    emoji: { id?: string | null; name: string; };
}

const MAX_MESSAGES = 500;

/** When each reaction arrived, by message. */
const times = new Map<string, Map<string, Reaction & { at: number; }>>();

const keyOf = ({ user_id, emoji }: Reaction) => `${user_id}:${emoji.id ?? emoji.name}`;

function openTimes(messageId: string) {
    const reactions = [...times.get(messageId)?.values() ?? []].sort((a, b) => b.at - a.at);
    openModal({
        title: t("Reaction times"),
        size: "sm",
        body: {
            type: "scroll", id: "reactions", maxHeight: 380, gap: 2,
            children: reactions.map(({ at, emoji, user_id, guild_id }): Equicord.UiNode => ({
                type: "row", gap: 10, align: "center", padding: 6, radius: 8, hover: true,
                children: [
                    emoji.id
                        ? { type: "image", src: `https://cdn.discordapp.com/emojis/${emoji.id}.png?size=48`, size: 20 }
                        : { type: "text", text: emoji.name, size: 18 },
                    { type: "avatar", userId: user_id, name: nameIn(guild_id, user_id), size: 24 },
                    { type: "text", text: nameIn(guild_id, user_id), weight: 600, flexGrow: 1 },
                    { type: "text", text: formatDate(at), size: 12, color: "muted" },
                ],
            })),
        },
        footer: [{ id: "close", label: "Close", variant: "secondary", action: "__eq_close__" }],
    });
}

definePlugin({
    name: "ReactionTimestamps",
    description: "Tells you when each reaction to a message arrived, from the moment you open Discord.",
    authors: [EquicordDevs.Kurt],
    tags: ["Reactions", "Chat"],

    contextMenus: {
        "message"(children, { messageId }) {
            if (!messageId || !times.get(messageId)?.size) return;
            children.push([{ id: "reaction-times", label: t("Reaction times"), onClick: () => openTimes(messageId) }]);
        },
    },

    gateway: {
        MESSAGE_REACTION_ADD(reaction: Reaction) {
            if (!reaction?.emoji || !UserStore.getCurrentUser()) return;
            const known = times.get(reaction.message_id) ?? new Map();
            known.set(keyOf(reaction), { ...reaction, at: Date.now() });
            times.set(reaction.message_id, known);
            if (times.size > MAX_MESSAGES) times.delete(times.keys().next().value!);
        },
        MESSAGE_REACTION_REMOVE(reaction: Reaction) {
            times.get(reaction.message_id)?.delete(keyOf(reaction));
        },
        MESSAGE_REACTION_REMOVE_ALL: ({ message_id }: Reaction) => void times.delete(message_id),
        MESSAGE_DELETE: ({ id }: { id: string; }) => void times.delete(id),
    },

    stop: () => times.clear(),
});
