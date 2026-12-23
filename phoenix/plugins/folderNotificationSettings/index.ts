/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { RestAPI } from "@api/RestAPI";
import { getLegacyUserSetting } from "@api/UserSettings";
import { t } from "@utils/i18n";
import { showToast } from "@utils/native";
import definePlugin from "@utils/types";

interface Folder {
    name: string;
    guildIds: string[];
}

function folderOf(guildId: string): Folder | undefined {
    const folders = getLegacyUserSetting<Record<string, any>[]>("guild_folders", []);
    if (!Array.isArray(folders)) return undefined;
    const folder = folders.find(entry => entry?.id != null && entry.guild_ids?.map(String).includes(guildId));
    return folder && { name: folder.name || t("this folder"), guildIds: folder.guild_ids.map(String) };
}

async function change({ name, guildIds }: Folder, patch: Record<string, boolean | number | object>) {
    try {
        await RestAPI.patch({ url: "/users/@me/guilds/settings", body: { guilds: Object.fromEntries(guildIds.map(id => [id, patch])) } as any });
        showToast?.(t("Changed {} servers in {}", guildIds.length, name), "success");
    } catch {
        showToast?.(t("Discord did not save the change. Try again in a moment."), "danger");
    }
}

definePlugin({
    name: "FolderNotificationSettings",
    description: "Changes the notifications of every server in a folder at once, from the menu of any of its servers.",
    tags: ["Notifications", "Servers"],
    authors: [{ name: "rusk", id: "1143039379317719121" }],

    contextMenus: {
        "guild-context"(children, { guildId }) {
            const folder = guildId && folderOf(guildId);
            if (!folder) return;
            const row = (id: string, label: string, patch: Record<string, boolean | number | object>) => ({ id: `folder-notifications-${id}`, label, onClick: () => void change(folder, patch) });
            children.push([{
                id: "folder-notifications",
                label: t("Whole folder ({})", folder.guildIds.length),
                children: [
                    row("mute", t("Mute"), { muted: true, mute_config: { end_time: null, selected_time_window: -1 } }),
                    row("unmute", t("Unmute"), { muted: false }),
                    row("all", t("Notify all messages"), { message_notifications: 0 }),
                    row("mentions", t("Notify only @mentions"), { message_notifications: 1 }),
                    row("nothing", t("Notify nothing"), { message_notifications: 2 }),
                    row("everyone-off", t("Suppress @everyone and @here"), { suppress_everyone: true }),
                    row("everyone-on", t("Allow @everyone and @here"), { suppress_everyone: false }),
                    row("roles-off", t("Suppress role mentions"), { suppress_roles: true }),
                    row("roles-on", t("Allow role mentions"), { suppress_roles: false }),
                ],
            }]);
        },
    },
});
