/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { GuildStore } from "@api/Stores";
import { copyToClipboard } from "@utils/clipboard";
import { Devs } from "@utils/constants";
import { t } from "@utils/i18n";
import definePlugin from "@utils/types";

definePlugin({
    name: "FlattenCopyServerInfo",
    description: "Copies the ID, name or icon of a server straight from its menu.",
    tags: ["Utility"],
    authors: [Devs.thororen],

    contextMenus: {
        "guild-context"(children, { guildId }) {
            const guild = guildId && GuildStore.getGuild(guildId);
            if (!guild) return;
            const row = (id: string, label: string, text: string) => ({ id: `flat-copy-${id}`, label, onClick: () => void copyToClipboard?.(text) });
            children.push([
                row("id", t("Copy server ID"), guildId),
                row("name", t("Copy server name"), guild.name),
                ...guild.icon ? [row("icon", t("Copy icon link"), `https://cdn.discordapp.com/icons/${guildId}/${guild.icon}.${guild.icon.startsWith("a_") ? "gif" : "png"}?size=1024`)] : [],
            ]);
        },
    },
});
