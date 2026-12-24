/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { RestAPI } from "@api/RestAPI";
import { definePluginSettings } from "@api/Settings";
import { ChannelStore, GuildStore, PermissionStore, SelectedChannelStore } from "@api/Stores";
import { EquicordDevs, PermissionsBits } from "@utils/constants";
import { insertTextIntoChatInputBox } from "@utils/discord";
import { t } from "@utils/i18n";
import { showToast } from "@utils/native";
import definePlugin, { OptionType } from "@utils/types";

const settings = definePluginSettings({
    userOutput: {
        type: OptionType.SELECT,
        description: "What to insert for a user.",
        options: [
            { label: "Mention user", value: "mention", default: true },
            { label: "User ID", value: "id" },
        ],
    },
    channelOutput: {
        type: OptionType.SELECT,
        description: "What to insert for a channel.",
        options: [
            { label: "#channel mention", value: "mention", default: true },
            { label: "Channel link", value: "link" },
        ],
    },
    inviteExpireAfter: {
        type: OptionType.SELECT,
        description: "Invite expiration.",
        options: [
            { label: "30 minutes", value: 1800 },
            { label: "1 hour", value: 3600 },
            { label: "6 hours", value: 21600 },
            { label: "12 hours", value: 43200 },
            { label: "1 day", value: 86400 },
            { label: "7 days", value: 604800 },
            { label: "Never", value: 0, default: true },
        ],
    },
    inviteMaxUses: {
        type: OptionType.SELECT,
        description: "Invite max uses.",
        options: [
            { label: "No limit", value: 0, default: true },
            { label: "1 use", value: 1 },
            { label: "5 uses", value: 5 },
            { label: "10 uses", value: 10 },
            { label: "25 uses", value: 25 },
            { label: "50 uses", value: 50 },
            { label: "100 uses", value: 100 },
        ],
    },
    inviteTemporaryMembership: {
        type: OptionType.BOOLEAN,
        default: false,
        description: "Grant temporary membership.",
    },
    reuseExistingInvites: {
        type: OptionType.BOOLEAN,
        default: false,
        description: "Reuse existing invite instead of creating a new one.",
    },
});

type Channel = Record<string, any>;

/** Text, voice, announcement, stage, forum and media channels take invites. */
const INVITABLE = new Set([0, 2, 5, 13, 15, 16]);

const canInvite = (channel?: Channel) =>
    !!channel && INVITABLE.has(channel.type) && PermissionStore.can(PermissionsBits.CREATE_INSTANT_INVITE, channel);

function inviteChannel(guildId: string): Channel | undefined {
    const guild = GuildStore.getGuild(guildId);
    const current = ChannelStore.getChannel(SelectedChannelStore.getChannelId() ?? "");
    const preferred = [guild?.system_channel_id, guild?.rules_channel_id, guild?.public_updates_channel_id]
        .map(id => id && ChannelStore.getChannel(id));
    const rest = ChannelStore.getChannels(guildId).slice().sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
    return [current?.guild_id === guildId ? current : undefined, ...preferred, ...rest].find(canInvite);
}

const usable = (invite: Record<string, any>) =>
    typeof invite.code === "string"
    && (!invite.expires_at || Date.parse(invite.expires_at) > Date.now())
    && (!invite.max_uses || (invite.uses ?? 0) < invite.max_uses);

async function insertInvite(guildId: string) {
    const channel = inviteChannel(guildId);
    if (!channel) return showToast?.(t("You cannot create invites in that server."), "danger");
    const url = `/channels/${channel.id}/invites`;
    const { reuseExistingInvites, inviteExpireAfter, inviteMaxUses, inviteTemporaryMembership } = settings.store;
    try {
        let code: string | undefined;
        if (reuseExistingInvites) {
            const { body } = await RestAPI.get<Record<string, any>[]>({ url });
            code = Array.isArray(body) ? body.find(usable)?.code : undefined;
        }
        code ??= (await RestAPI.post<{ code?: string; }>({
            url,
            body: { max_age: inviteExpireAfter, max_uses: inviteMaxUses, temporary: inviteTemporaryMembership, unique: true },
        })).body?.code;
        if (!code) throw new Error("The answer has no code");
        insertTextIntoChatInputBox(`https://discord.gg/${code} `);
    } catch (error) {
        console.warn("Dragify", error);
        showToast?.(t("The invite could not be created."), "danger");
    }
}

function channelText(id: string): string {
    const guildId = ChannelStore.getChannel(id)?.guild_id;
    return guildId && settings.store.channelOutput === "mention" ? `<#${id}> ` : `https://discord.com/channels/${guildId ?? "@me"}/${id} `;
}

const item = (label: string, onClick: () => void) => [{ id: "dragify-insert", label: t(label), onClick }];

definePlugin({
    name: "Dragify",
    description: "Right click a user, a channel or a server to insert a mention or an invite in the chat you are in.",
    tags: ["Chat", "Servers", "Utility", "Voice"],
    authors: [EquicordDevs.justjxke],
    isModified: true,
    settings,

    contextMenus: {
        "user-context"(children, { userId }) {
            if (userId) children.push(item("Insert in chat", () =>
                insertTextIntoChatInputBox(settings.store.userOutput === "id" ? `${userId} ` : `<@${userId}> `)));
        },
        "channel-context"(children, { channelId }) {
            if (channelId) children.push(item("Insert in chat", () => insertTextIntoChatInputBox(channelText(channelId))));
        },
        "guild-context"(children, { guildId }) {
            if (guildId) children.push(item("Insert an invite in chat", () => void insertInvite(guildId)));
        },
    },
});
