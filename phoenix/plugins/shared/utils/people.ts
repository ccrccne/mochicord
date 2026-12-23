/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { RestAPI } from "@api/RestAPI";
import { ChannelStore, GuildStore, UserStore } from "@api/Stores";
import { t } from "@utils/i18n";
import { openChannel, openExternal, showToast } from "@utils/native";
import { recipientIds, userNames } from "@utils/places";

export const memberId = (member: Record<string, any> | undefined): string | undefined => member?.user?.id ?? member?.user_id;

/** The nickname someone has in a server, when Phoenix knows that member. */
export function nickOf(guildId: string, userId: string): string | undefined {
    const members: Record<string, any>[] = GuildStore.getGuild(guildId)?.members ?? [];
    return members.find(member => memberId(member) === userId)?.nick || undefined;
}

export const nameIn = (guildId: string | null | undefined, userId: string) =>
    guildId && nickOf(guildId, userId) || userNames(userId)[0] || t("Someone");

export function avatarUrl(user: { id: string; avatar?: string | null; } | undefined, size = 64): string {
    if (!user) return "https://cdn.discordapp.com/embed/avatars/0.png";
    if (user.avatar) return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=${size}`;
    return `https://cdn.discordapp.com/embed/avatars/${(BigInt(user.id) >> 22n) % 6n}.png`;
}

/** Opens the direct messages with someone, like the Message button of a profile. */
export async function openDm(userId: string): Promise<void> {
    try {
        let id = ChannelStore.getPrivateChannels().find(channel => channel.type === 1 && recipientIds(channel)[0] === userId)?.id as string | undefined;
        id ??= (await RestAPI.post<{ id: string; }>({ url: "/users/@me/channels", body: { recipients: [userId] } })).body.id;
        if (openChannel) openChannel(id, null);
        else openExternal?.(`discord://-/channels/@me/${id}`);
    } catch {
        showToast?.(t("Could not open a DM with {}.", userNames(userId)[0] ?? UserStore.getUser(userId)?.username ?? userId), "danger");
    }
}
