/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { addContextMenuItem } from "@api/ContextMenu";
import { pickFiles } from "@api/Files";
import { ChannelStore, PermissionStore, UserStore } from "@api/Stores";
import { EquicordDevs, PermissionsBits } from "@utils/constants";
import { t } from "@utils/i18n";
import { showToast } from "@utils/native";
import definePlugin from "@utils/types";
import { sendFile } from "@utils/uploads";

let removeItem: (() => void) | undefined;

function canSend(channelId: string | undefined): channelId is string {
    const channel = channelId && ChannelStore.getChannel(channelId);
    if (!channel) return false;
    return !channel.guild_id || PermissionStore.can(PermissionsBits.SEND_MESSAGES, channel) && PermissionStore.can(PermissionsBits.ATTACH_FILES, channel);
}

async function sendClip(channelId: string) {
    const file = (await pickFiles({ accept: ".mp4" }))?.[0];
    if (!file) return;
    if (!/\.mp4$/i.test(file.name)) return void showToast?.(t("Clips have to be MP4 videos."), "warning");
    showToast?.(t("Uploading {}…", file.name), "info");
    try {
        await sendFile(channelId, file, "video/mp4", {
            is_clip: true,
            title: file.name.replace(/\.mp4$/i, ""),
            clip_created_at: new Date().toISOString(),
            clip_participant_ids: [UserStore.getCurrentUser()?.id].filter(Boolean),
        });
    } catch {
        showToast?.(t("The clip could not be sent. It may be too big for this chat."), "danger");
    }
}

definePlugin({
    name: "ClipUpload",
    description: "Sends an MP4 video from your PC as a Discord clip, from the + button of the chat.",
    tags: ["Media", "Utility"],
    authors: [EquicordDevs.qdnx, EquicordDevs.BachLe2000, EquicordDevs.pandaptable, EquicordDevs.Nyro, EquicordDevs.Jahsohsani],

    start() {
        removeItem = addContextMenuItem("channel-attach", {
            id: "clip-upload",
            label: t("Send as clip"),
            icon: "icons/Clips.svg",
            render: ({ channelId }) => canSend(channelId) ? {} : null,
            onClick({ channelId }) {
                if (canSend(channelId)) void sendClip(channelId);
            },
        });
    },

    stop() {
        removeItem?.();
        removeItem = undefined;
    },
});
