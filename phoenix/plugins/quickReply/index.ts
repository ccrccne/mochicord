/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { addChatBarButton, removeChatBarButton, updateChatBarButton } from "@api/ChatButtons";
import { addKeyListener, KeyboardEvent, removeKeyListener } from "@api/Keyboard";
import { isPluginEnabled } from "@api/PluginManager";
import { RestAPI } from "@api/RestAPI";
import { definePluginSettings } from "@api/Settings";
import { ChannelStore, MessageStore, PermissionStore, RelationshipStore, SelectedChannelStore, UserStore } from "@api/Stores";
import { Devs, PermissionsBits } from "@utils/constants";
import { t } from "@utils/i18n";
import { openModal } from "@utils/modal";
import { showToast } from "@utils/native";
import { nameIn } from "@utils/people";
import { compareIds } from "@utils/places";
import definePlugin, { OptionType } from "@utils/types";

type Message = Record<string, any>;

const BUTTON = "quick-reply";
/** Normal messages, replies, and commands of an app. */
const REPLYABLE = new Set([0, 19, 20, 23]);
const EPHEMERAL = 1 << 6;

const settings = definePluginSettings({
    shouldMention: {
        type: OptionType.SELECT,
        description: "Ping reply by default",
        options: [
            { label: "Follow NoReplyMention plugin (if enabled)", value: 2, default: true },
            { label: "Enabled", value: 1 },
            { label: "Disabled", value: 0 },
        ],
    },
    ignoreBlockedAndIgnored: {
        type: OptionType.BOOLEAN,
        description: "Ignore messages by blocked/ignored users when navigating",
        default: true,
    },
});

let replying: { channelId: string; message: Message; } | undefined;
let editing: { channelId: string; id: string; } | undefined;
let button = false;
let modal: Equicord.CustomModalHandle | undefined;

function showReply() {
    if (!replying) {
        if (button) removeChatBarButton(BUTTON);
        button = false;
        return;
    }
    const { channelId, message } = replying;
    const name = nameIn(ChannelStore.getChannel(channelId)?.guild_id, message.author.id);
    const text = String(message.content ?? "").replace(/\s+/g, " ").slice(0, 40);
    const meta = {
        label: t("Replying to {}", name),
        tooltip: text ? t("“{}” Click to cancel.", text) : t("Click to cancel."),
        icon: "icons/ArrowAngleLeftUp.svg",
        showLabel: true,
        active: true,
        onClick: cancelReply,
    };
    if (button) updateChatBarButton(BUTTON, meta);
    else addChatBarButton(BUTTON, meta);
    button = true;
}

function cancelReply() {
    replying = undefined;
    showReply();
}

/** The message above or below the picked one, nothing below the newest. */
function next(channelId: string, current: string | undefined, isUp: boolean, own: boolean): Message | undefined {
    const me = UserStore.getCurrentUser()?.id;
    const messages = (MessageStore.getMessages(channelId) as Message[])
        .filter(message => message.author && !message.deleted && REPLYABLE.has(message.type ?? 0) && !((message.flags ?? 0) & EPHEMERAL)
            && (!own || message.author.id === me && message.type !== 20)
            && !(settings.store.ignoreBlockedAndIgnored && RelationshipStore.getRelationship(message.author.id)?.type === 2))
        .sort((a, b) => compareIds(a.id, b.id));
    if (!current) return isUp ? messages.at(-1) : undefined;
    return isUp
        ? messages.filter(message => compareIds(message.id, current) < 0).at(-1) ?? messages.find(message => message.id === current)
        : messages.find(message => compareIds(message.id, current) > 0);
}

function edit(channelId: string, message: Message) {
    modal?.close();
    let content = String(message.content ?? "");
    const opened = openModal({
        title: t("Edit message"),
        size: "md",
        body: { type: "input", id: "content", value: content, multiline: true, action: "content" },
        footer: [
            { id: "cancel", label: "Cancel", variant: "secondary", action: "__eq_close__" },
            { id: "save", label: "Save", variant: "primary", action: "save" },
        ],
        onAction(action, value = "") {
            if (action === "content") content = value;
            if (action !== "save") return;
            opened.close();
            if (!content.trim() || content === message.content) return;
            RestAPI.patch({ url: `/channels/${channelId}/messages/${message.id}`, body: { content } })
                .catch(() => showToast?.(t("Discord did not save the change. Try again in a moment."), "danger"));
        },
        onClose() {
            if (modal !== opened) return;
            modal = undefined;
        },
    });
    modal = opened;
}

function onKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape" && replying) return cancelReply();
    const isUp = event.key === "ArrowUp";
    if (!isUp && event.key !== "ArrowDown") return;
    if (!event.ctrlKey || event.altKey || event.metaKey) return;
    const channelId = SelectedChannelStore.getChannelId();
    if (!channelId) return;
    event.preventDefault();
    if (event.shiftKey) {
        const message = next(channelId, editing?.channelId === channelId ? editing.id : undefined, isUp, true);
        editing = message && { channelId, id: message.id };
        if (message) edit(channelId, message);
        return;
    }
    const channel = ChannelStore.getChannel(channelId);
    if (channel?.guild_id && !PermissionStore.can(PermissionsBits.SEND_MESSAGES, channel)) return;
    const message = next(channelId, replying?.channelId === channelId ? replying.message.id : undefined, isUp, false);
    replying = message && { channelId, message };
    showReply();
}

definePlugin({
    name: "QuickReply",
    description: "Reply to (ctrl + up/down) and edit (ctrl + shift + up/down) messages via keybinds",
    tags: ["Chat", "Shortcuts"],
    authors: [Devs.fawn, Devs.Ven, Devs.pylix],
    isVencord: true,
    settings,

    start: () => addKeyListener("keydown", onKeyDown),

    stop() {
        removeKeyListener("keydown", onKeyDown);
        cancelReply();
        editing = undefined;
        modal?.close();
        modal = undefined;
    },

    onBeforeRestRequest(request) {
        if (!replying || request.method !== "POST" || !request.body || typeof request.body !== "object") return;
        const { channelId, message } = replying;
        if (request.url.split("?")[0] !== `/channels/${channelId}/messages`) return;
        if (!request.body.message_reference) {
            request.body.message_reference = { channel_id: channelId, message_id: message.id };
            const { shouldMention } = settings.store;
            if (shouldMention === 0 || shouldMention === 2 && isPluginEnabled("NoReplyMention"))
                request.body.allowed_mentions = { parse: ["users", "roles", "everyone"], replied_user: false };
        }
        cancelReply();
    },

    gateway: {
        "equicord:channel-select"() {
            editing = undefined;
            cancelReply();
        },
        MESSAGE_DELETE({ id }: { id: string; }) {
            if (replying?.message.id === id) cancelReply();
        },
    },
});
