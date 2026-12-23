/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { addContextMenuItem } from "@api/ContextMenu";
import { pickFiles } from "@api/Files";
import { ChannelStore, PermissionStore } from "@api/Stores";
import { Devs, PermissionsBits } from "@utils/constants";
import { t } from "@utils/i18n";
import { showToast } from "@utils/native";
import definePlugin from "@utils/types";
import { sendFile } from "@utils/uploads";

import { readOpus } from "./opus";

const VOICE_MESSAGE = 1 << 13;

let removeItem: (() => void) | undefined;

function canSend(channelId: string | undefined): channelId is string {
    const channel = channelId && ChannelStore.getChannel(channelId);
    if (!channel) return false;
    return !channel.guild_id || PermissionStore.can(PermissionsBits.SEND_VOICE_MESSAGES, channel) && PermissionStore.can(PermissionsBits.SEND_MESSAGES, channel);
}

async function sendVoice(channelId: string) {
    const file = (await pickFiles({ accept: ".ogg,.opus" }))?.[0];
    if (!file) return;
    const audio = readOpus(file.bytes);
    if (!audio) return void showToast?.(t("Voice messages have to be Ogg Opus files (.ogg or .opus)."), "warning");
    try {
        await sendFile(
            channelId,
            { name: "voice-message.ogg", bytes: file.bytes },
            "audio/ogg",
            { waveform: audio.waveform, duration_secs: audio.duration },
            { flags: VOICE_MESSAGE },
        );
    } catch {
        showToast?.(t("The voice message could not be sent."), "danger");
    }
}

definePlugin({
    name: "VoiceMessages",
    description: "Sends an Ogg Opus recording from your PC as a voice message, from the + button of the chat.",
    tags: ["Voice"],
    authors: [Devs.Ven, Devs.Vap, Devs.Nickyux],
    isVencord: true,
    isModified: true,

    start() {
        removeItem = addContextMenuItem("channel-attach", {
            id: "vc-send-vmsg",
            label: t("Send a recording as voice message"),
            icon: "icons/Microphone.svg",
            render: ({ channelId }) => canSend(channelId) ? {} : null,
            onClick({ channelId }) {
                if (canSend(channelId)) void sendVoice(channelId);
            },
        });
    },

    stop() {
        removeItem?.();
        removeItem = undefined;
    },
});
