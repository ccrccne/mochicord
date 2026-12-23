/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { addServerListElement, removeServerListElement, updateServerListElement } from "@api/ServerList";
import { ChannelStore, UserStore } from "@api/Stores";
import { Devs } from "@utils/constants";
import { t } from "@utils/i18n";
import { openChannel } from "@utils/native";
import { avatarUrl, nameIn } from "@utils/people";
import definePlugin from "@utils/types";

const ID = "home-typing";
/** How long Discord keeps someone typing after the last event. */
const LASTS = 10_000;

const typing = new Map<string, { userId: string; timer: number; }>();
let shown = false;

function draw() {
    const first = [...typing][0];
    if (!first) {
        if (shown) removeServerListElement(ID);
        shown = false;
        return;
    }
    const [channelId, { userId }] = first;
    const tooltip = typing.size > 1 ? t("{} people are typing in your DMs", typing.size) : t("{} is typing…", nameIn(null, userId));
    const user = UserStore.getUser(userId) as { id: string; avatar?: string; } | undefined;
    const item = {
        tooltip,
        imageUrl: user && avatarUrl(user),
        icon: "icons/Pencil.svg",
        position: "above" as const,
        badge: "…",
        unread: true,
        onClick: () => void openChannel?.(channelId, null),
    };
    if (shown) updateServerListElement(ID, item);
    else addServerListElement(ID, item);
    shown = true;
}

function forget(channelId: string) {
    const entry = typing.get(channelId);
    if (!entry) return;
    clearTimeout(entry.timer);
    typing.delete(channelId);
    draw();
}

definePlugin({
    name: "HomeTyping",
    description: "Shows above your servers who is typing in your DMs",
    tags: ["Chat"],
    authors: [Devs.Samwich],

    gateway: {
        TYPING_START(data: { channel_id: string; user_id: string; guild_id?: string; }) {
            if (data.guild_id || data.user_id === UserStore.getCurrentUser()?.id) return;
            if (!ChannelStore.getPrivateChannels().some(channel => channel.id === data.channel_id)) return;
            const entry = typing.get(data.channel_id);
            if (entry) clearTimeout(entry.timer);
            typing.set(data.channel_id, { userId: data.user_id, timer: setTimeout(() => forget(data.channel_id), LASTS) });
            draw();
        },
        MESSAGE_CREATE(message: { channel_id: string; author?: { id: string; }; }) {
            if (typing.get(message.channel_id)?.userId === message.author?.id) forget(message.channel_id);
        },
    },

    stop() {
        for (const { timer } of typing.values()) clearTimeout(timer);
        typing.clear();
        draw();
    },
});
