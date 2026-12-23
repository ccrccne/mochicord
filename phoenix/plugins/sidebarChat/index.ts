/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { generateId } from "@api/Commands";
import { RestAPI } from "@api/RestAPI";
import { ChannelStore, MessageStore, PermissionStore, UserStore } from "@api/Stores";
import { Devs, EquicordDevs, PermissionsBits } from "@utils/constants";
import { t } from "@utils/i18n";
import { openModal } from "@utils/modal";
import { openChannel, showToast } from "@utils/native";
import { nameIn } from "@utils/people";
import { channelName, compareIds, formatDate, recipientIds } from "@utils/places";
import definePlugin from "@utils/types";

type Message = Record<string, any>;

const SHOWN = 25;
/** Text, voice, announcements, threads, stages and direct messages. */
const READABLE = new Set([0, 1, 2, 3, 5, 10, 11, 12, 13]);

let chat: { channelId: string; guildId: string | null; messages: Message[]; draft: string; modal: Equicord.CustomModalHandle; } | undefined;
let previous: string | undefined;

function canOpen(channelId: string | undefined): channelId is string {
    const channel = channelId && ChannelStore.getChannel(channelId);
    if (!channel || !READABLE.has(channel.type)) return false;
    return !channel.guild_id || PermissionStore.can(PermissionsBits.VIEW_CHANNEL, channel);
}

function textOf(message: Message): string {
    const extra = (message.attachments ?? []).map((file: Message) => `[${file.filename}]`);
    return [message.content, ...extra].filter(Boolean).join(" ") || t("(no text)");
}

function body(guildId: string | null, messages: Message[], draft: string): Equicord.UiNode {
    return {
        type: "stack", gap: 12,
        children: [
            {
                type: "scroll", id: "messages", height: 360, gap: 6,
                // The newest goes first, where the box opens.
                children: [...messages].reverse().map((message): Equicord.UiNode => ({
                    type: "row", gap: 10, align: "start", padding: 4,
                    children: [
                        { type: "avatar", userId: message.author?.id, name: message.author?.username, size: 28 },
                        {
                            type: "stack", gap: 2, flexGrow: 1,
                            children: [
                                {
                                    type: "row", gap: 8, align: "center",
                                    children: [
                                        { type: "text", text: message.author ? nameIn(guildId, message.author.id) : t("Someone"), weight: 600 },
                                        { type: "text", text: message.timestamp ? formatDate(Date.parse(message.timestamp)) : "", size: 11, color: "muted" },
                                    ],
                                },
                                { type: "text", text: textOf(message) },
                            ],
                        },
                    ],
                })),
            },
            { type: "input", id: "draft", value: draft, placeholder: t("Write a message…"), multiline: true, action: "draft" },
        ],
    };
}

const draw = () => void chat?.modal.update({ body: body(chat.guildId, chat.messages, chat.draft) });

async function send() {
    const current = chat;
    const content = current?.draft.trim();
    if (!current || !content) return;
    current.draft = "";
    draw();
    try {
        await RestAPI.post({ url: `/channels/${current.channelId}/messages`, body: { content, nonce: generateId() } });
    } catch {
        current.draft = content;
        draw();
        showToast?.(t("The message could not be sent."), "danger");
    }
}

async function openChat(channelId: string) {
    chat?.modal.close();
    const guildId: string | null = ChannelStore.getChannel(channelId)?.guild_id ?? null;
    const messages = [...MessageStore.getMessages(channelId, SHOWN)].sort((a, b) => compareIds(a.id, b.id));
    const modal = openModal({
        title: channelName(channelId, guildId),
        size: "md",
        body: body(guildId, messages, ""),
        footer: [
            { id: "go", label: t("Go to the channel"), variant: "secondary", action: "go" },
            { id: "send", label: t("Send"), variant: "primary", action: "send" },
        ],
        onAction(action, value = "") {
            if (chat?.modal !== modal) return;
            if (action === "draft") chat.draft = value;
            else if (action === "send") void send();
            else if (action === "go") {
                modal.close();
                void openChannel?.(channelId, guildId);
            }
        },
        onClose() {
            if (chat?.modal === modal) chat = undefined;
        },
    });
    chat = { channelId, guildId, messages, draft: "", modal };
    previous = channelId;
    try {
        const { body: fetched } = await RestAPI.get<Message[]>({ url: `/channels/${channelId}/messages`, query: { limit: SHOWN } });
        if (chat?.modal !== modal) return;
        chat.messages = [...fetched].reverse();
        draw();
    } catch {
        if (!messages.length) showToast?.(t("The messages could not be loaded."), "danger");
    }
}

async function openWith(userId: string) {
    const known = ChannelStore.getPrivateChannels().find(channel => channel.type === 1 && recipientIds(channel)[0] === userId)?.id;
    try {
        await openChat(known ?? (await RestAPI.post<{ id: string; }>({ url: "/users/@me/channels", body: { recipients: [userId] } })).body.id);
    } catch {
        showToast?.(t("Could not open a DM with {}.", nameIn(null, userId)), "danger");
    }
}

const channelMenu: NavContextMenuPatchCallback = (children, { channelId }) => {
    if (canOpen(channelId)) children.push([{ id: "sidebar-chat", label: t("Open in a window"), onClick: () => void openChat(channelId) }]);
};

definePlugin({
    name: "SidebarChat",
    description: "Opens a channel or DM in a small window to read and write without leaving where you are.",
    tags: ["Appearance", "Chat", "Servers"],
    authors: [Devs.Joona, EquicordDevs.justjxke],

    contextMenus: {
        "user-context"(children, { userId }) {
            if (!userId || userId === UserStore.getCurrentUser()?.id) return;
            children.push([{ id: "sidebar-chat-user", label: t("Open in a window"), onClick: () => void openWith(userId) }]);
        },
        "channel-context": channelMenu,
        "thread-context": channelMenu,
        "gdm-context": channelMenu,
    },

    toolboxActions: {
        "Open Previous Chat"() {
            if (canOpen(previous)) void openChat(previous);
        },
    },

    gateway: {
        MESSAGE_CREATE(message: Message) {
            if (message.channel_id !== chat?.channelId) return;
            chat!.messages = [...chat!.messages.filter(entry => entry.id !== message.id), message].slice(-SHOWN);
            draw();
        },
        MESSAGE_UPDATE(message: Message) {
            if (message.channel_id !== chat?.channelId) return;
            chat!.messages = chat!.messages.map(entry => entry.id === message.id ? { ...entry, ...message } : entry);
            draw();
        },
        MESSAGE_DELETE(message: Message) {
            if (message.channel_id !== chat?.channelId) return;
            chat!.messages = chat!.messages.filter(entry => entry.id !== message.id);
            draw();
        },
    },

    stop() {
        chat?.modal.close();
        chat = undefined;
        previous = undefined;
    },
});
