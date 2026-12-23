/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { addHeaderBarButton, removeHeaderBarButton, updateHeaderBarButton } from "@api/HeaderBar";
import { definePluginSettings } from "@api/Settings";
import { GuildStore, SelectedChannelStore, UserStore, WindowStore } from "@api/Stores";
import { Devs } from "@utils/constants";
import { t } from "@utils/i18n";
import { openModal } from "@utils/modal";
import { openChannel } from "@utils/native";
import { channelName } from "@utils/places";
import definePlugin, { OptionType } from "@utils/types";

const ID = "unread-count";
const MAX_SHOWN = 60;

const settings = definePluginSettings({
    showOnMutedChannels: {
        description: "Show unread count on muted channels",
        type: OptionType.BOOLEAN,
        default: false,
        onChange: () => draw(),
    },
    notificationCountLimit: {
        description: "Show +99 instead of true amount",
        type: OptionType.BOOLEAN,
        default: false,
        onChange: () => draw(),
    },
});

interface Unread {
    guildId: string | null;
    count: number;
}

const unread = new Map<string, Unread>();
const muted = new Set<string>();
let shown = false;
let modal: Equicord.CustomModalHandle | undefined;

const amount = (count: number) => settings.store.notificationCountLimit && count > 99 ? "+99" : String(count);

const visible = () => [...unread]
    .filter(([id, { guildId }]) => settings.store.showOnMutedChannels || !muted.has(id) && !(guildId && muted.has(guildId)))
    .sort((a, b) => b[1].count - a[1].count);

function body(): Equicord.UiNode {
    const channels = visible();
    if (!channels.length) return { type: "text", text: t("Nothing new since you opened Discord."), color: "muted" };
    return {
        type: "scroll", id: "unread", maxHeight: 380, gap: 2,
        children: channels.slice(0, MAX_SHOWN).map(([id, { guildId, count }]): Equicord.UiNode => ({
            type: "row", gap: 10, align: "center", padding: 8, radius: 8, hover: true,
            children: [
                { type: "badge", text: amount(count) },
                { type: "text", text: channelName(id, guildId), weight: 600, flexGrow: 1 },
                { type: "text", text: guildId ? GuildStore.getGuild(guildId)?.name ?? "" : t("Direct message"), size: 12, color: "muted" },
                { type: "button", id: `open-${id}`, label: t("Open"), variant: "secondary", size: "small", action: `open:${id}` },
            ],
        })),
    };
}

function openUnread() {
    modal?.close();
    const opened = openModal({
        title: t("Unread messages"),
        size: "md",
        body: body(),
        footer: [{ id: "close", label: "Close", variant: "secondary", action: "__eq_close__" }],
        onAction(action) {
            const id = action.split(":")[1];
            const entry = unread.get(id);
            if (!entry) return;
            opened.close();
            void openChannel?.(id, entry.guildId);
        },
        onClose() {
            if (modal === opened) modal = undefined;
        },
    });
    modal = opened;
}

function draw() {
    const total = visible().reduce((sum, [, { count }]) => sum + count, 0);
    modal?.update({ body: body() });
    if (!total) {
        if (shown) removeHeaderBarButton(ID);
        shown = false;
        return;
    }
    const item = { icon: "icons/Bell.svg", label: amount(total), tooltip: t("Unread messages"), showLabel: true, onClick: openUnread };
    if (shown) updateHeaderBarButton(ID, item);
    else addHeaderBarButton(ID, item);
    shown = true;
}

function read(channelId: string | undefined) {
    if (channelId && unread.delete(channelId)) draw();
}

function learnMuted(entry: Record<string, any>) {
    const mark = (id: string | null | undefined, on: boolean) => void (id && (on ? muted.add(id) : muted.delete(id)));
    mark(entry.guild_id, !!entry.muted);
    for (const channel of entry.channel_overrides ?? []) mark(channel.channel_id, !!channel.muted);
}

definePlugin({
    name: "UnreadCountBadge",
    description: "Counts the messages you have not read since you opened Discord and lists them by channel.",
    tags: ["Appearance", "Customisation", "Servers"],
    authors: [Devs.Joona],
    settings,

    toolboxActions: { "Unread messages": openUnread },

    gateway: {
        READY(data: Record<string, any>) {
            const entries = data.user_guild_settings?.entries ?? data.user_guild_settings;
            if (Array.isArray(entries)) entries.forEach(learnMuted);
        },
        USER_GUILD_SETTINGS_UPDATE(entry: Record<string, any>) {
            learnMuted(entry);
            draw();
        },
        MESSAGE_CREATE(message: Record<string, any>) {
            const id = message.channel_id;
            if (!message.author || message.author.id === UserStore.getCurrentUser()?.id) return;
            if (id === SelectedChannelStore.getChannelId() && WindowStore.isFocused()) return;
            unread.set(id, { guildId: message.guild_id ?? null, count: (unread.get(id)?.count ?? 0) + 1 });
            draw();
        },
        MESSAGE_ACK: ({ channel_id }: { channel_id?: string; }) => read(channel_id),
        "equicord:channel-select": ({ channelId }: { channelId?: string; }) => read(channelId),
    },

    stop() {
        unread.clear();
        modal?.close();
        modal = undefined;
        draw();
    },
});
