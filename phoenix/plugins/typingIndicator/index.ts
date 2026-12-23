/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { addHeaderBarButton, removeHeaderBarButton, updateHeaderBarButton } from "@api/HeaderBar";
import { definePluginSettings } from "@api/Settings";
import { ChannelStore, GuildStore, RelationshipStore, SelectedChannelStore, UserStore } from "@api/Stores";
import { Devs } from "@utils/constants";
import { t } from "@utils/i18n";
import { openChannel } from "@utils/native";
import { nameIn } from "@utils/people";
import { channelName } from "@utils/places";
import definePlugin, { OptionType } from "@utils/types";

const ID = "typing-indicator";
/** How long Discord keeps someone typing after the last event. */
const LASTS = 10_000;

const settings = definePluginSettings({
    includeCurrentChannel: {
        type: OptionType.BOOLEAN,
        description: "Whether to show the typing indicator for the currently selected channel",
        default: true,
        onChange: () => draw(),
    },
    includeBlockedUsers: {
        type: OptionType.BOOLEAN,
        description: "Whether to show the typing indicator for blocked users.",
        default: false,
        onChange: () => draw(),
    },
});

interface Typing {
    channelId: string;
    guildId: string;
    userId: string;
    timer: number;
}

const typing = new Map<string, Typing>();
let shown = false;

function visible() {
    const current = SelectedChannelStore.getChannelId();
    const guildId = current && ChannelStore.getChannel(current)?.guild_id;
    if (!guildId) return [];
    return [...typing.values()].filter(entry => entry.guildId === guildId
        && (settings.store.includeCurrentChannel || entry.channelId !== current)
        && (settings.store.includeBlockedUsers || RelationshipStore.getRelationship(entry.userId)?.type !== 2));
}

function draw() {
    const entries = visible();
    if (!entries.length) {
        if (shown) removeHeaderBarButton(ID);
        shown = false;
        return;
    }
    const channels = [...new Set(entries.map(entry => entry.channelId))];
    const [first] = entries;
    const name = channelName(first.channelId, first.guildId);
    const item = {
        icon: "icons/Pencil.svg",
        label: channels.length > 1 ? t("Typing in {} channels", channels.length) : t("Typing in {}", name),
        tooltip: channels.map(id => `${channelName(id, first.guildId)}: ${entries.filter(entry => entry.channelId === id).map(entry => nameIn(entry.guildId, entry.userId)).join(", ")}`).join("\n"),
        showLabel: true,
        onClick: () => void openChannel?.(first.channelId, first.guildId),
    };
    if (shown) updateHeaderBarButton(ID, item);
    else addHeaderBarButton(ID, item);
    shown = true;
}

function forget(key: string) {
    const entry = typing.get(key);
    if (!entry) return;
    clearTimeout(entry.timer);
    typing.delete(key);
    draw();
}

definePlugin({
    name: "TypingIndicator",
    description: "Shows at the top which channels of the server have someone typing, and who. Click it to go there.",
    tags: ["Notifications", "Appearance", "Servers"],
    authors: [Devs.Nuckyz, Devs.fawn, Devs.Sqaaakoi],
    isVencord: true,
    isModified: true,
    settings,

    gateway: {
        TYPING_START({ channel_id: channelId, guild_id: guildId, user_id: userId }: Record<string, string>) {
            if (!guildId || !GuildStore.getGuild(guildId) || userId === UserStore.getCurrentUser()?.id) return;
            const key = `${channelId}:${userId}`;
            const known = typing.get(key);
            if (known) clearTimeout(known.timer);
            typing.set(key, { channelId, guildId, userId, timer: setTimeout(() => forget(key), LASTS) });
            draw();
        },
        MESSAGE_CREATE: (message: Record<string, any>) => forget(`${message.channel_id}:${message.author?.id}`),
        "equicord:channel-select": draw,
    },

    stop() {
        for (const { timer } of typing.values()) clearTimeout(timer);
        typing.clear();
        draw();
    },
});
