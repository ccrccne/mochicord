/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { RestAPI } from "@api/RestAPI";
import { GuildStore, UserStore } from "@api/Stores";
import { EquicordDevs } from "@utils/constants";
import { t } from "@utils/i18n";
import { openModal } from "@utils/modal";
import { formatDate, userNames } from "@utils/places";
import definePlugin from "@utils/types";

interface Shared {
    id: string;
    nick?: string | null;
    member?: Record<string, any> | null;
}

const MAX_SERVERS = 60;

let modal: Equicord.CustomModalHandle | undefined;

const colour = (value: number) => value ? `#${value.toString(16).padStart(6, "0")}` : "muted";

function topRole(guildId: string, member: Record<string, any>) {
    const own = new Set<string>(member.roles ?? []);
    const roles: Record<string, any>[] = GuildStore.getGuild(guildId)?.roles ?? [];
    return roles.filter(role => own.has(role.id)).sort((a, b) => b.position - a.position)[0];
}

function row({ id, nick, member }: Shared): Equicord.UiNode {
    const guild = GuildStore.getGuild(id);
    const role = member && topRole(id, member);
    const joined = member?.joined_at && t("Joined {}", formatDate(Date.parse(member.joined_at)));
    const details = [nick, joined].filter(Boolean).join(" · ");
    return {
        type: "row", gap: 12, align: "center", padding: 8, radius: 8, hover: true,
        children: [
            ...guild?.icon ? [{ type: "image" as const, src: `https://cdn.discordapp.com/icons/${id}/${guild.icon}.png?size=64`, size: 36, radius: 10 }] : [],
            {
                type: "stack", gap: 2, flexGrow: 1,
                children: [
                    { type: "text", text: guild?.name ?? t("Server"), weight: 600 },
                    { type: "text", text: details || (member === undefined ? t("Loading…") : t("No join date")), size: 12, color: "muted" },
                ],
            },
            ...role ? [{ type: "dot" as const, color: colour(role.color), size: 8 }, { type: "text" as const, text: role.name, size: 12, color: "muted" }] : [],
        ],
    };
}

const body = (servers: Shared[], status?: string): Equicord.UiNode => ({
    type: "stack", gap: 12,
    children: [
        { type: "text", text: status ?? t("{} servers in common", servers.length), size: 12, color: "muted" },
        { type: "scroll", id: "mutual", height: 380, gap: 2, children: servers.map(row) },
    ],
});

async function openServers(userId: string) {
    modal?.close();
    const opened = openModal({
        title: userNames(userId)[0] ?? UserStore.getUser(userId)?.username ?? userId,
        size: "md",
        body: body([], t("Loading…")),
        footer: [{ id: "close", label: "Close", variant: "secondary", action: "__eq_close__" }],
        onClose() {
            if (modal === opened) modal = undefined;
        },
    });
    modal = opened;
    const profile = (guildId?: string) => RestAPI.get<Record<string, any>>({
        url: `/users/${userId}/profile`,
        query: guildId ? { with_mutual_guilds: false, guild_id: guildId } : { with_mutual_guilds: true },
    });
    let servers: Shared[];
    try {
        servers = ((await profile()).body.mutual_guilds ?? []).slice(0, MAX_SERVERS);
    } catch {
        if (modal === opened) opened.update({ body: body([], t("Discord did not answer. Try again in a moment.")) });
        return;
    }
    for (const server of servers) {
        if (modal !== opened) return;
        opened.update({ body: body(servers) });
        const known = (GuildStore.getGuild(server.id)?.members ?? []).find((member: any) => (member.user?.id ?? member.user_id) === userId);
        server.member = known?.joined_at ? known : await profile(server.id).then(({ body }) => body.guild_member ?? null, () => null);
    }
    if (modal === opened) opened.update({ body: body(servers) });
}

definePlugin({
    name: "BetterMutualServers",
    description: "Shows roles and join dates in the Mutual Servers list.",
    tags: ["Roles", "Servers"],
    authors: [EquicordDevs.Z1xus],

    contextMenus: {
        "user-context"(children, { userId }) {
            if (!userId || userId === UserStore.getCurrentUser()?.id) return;
            children.push([{ id: "better-mutual-servers", label: t("Servers in common"), onClick: () => void openServers(userId) }]);
        },
    },

    stop() {
        modal?.close();
        modal = undefined;
    },
});
