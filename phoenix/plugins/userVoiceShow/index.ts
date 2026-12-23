import { sendGatewayPayload } from "@api/Gateway";
import { refreshMemberListDecorators } from "@api/MemberListDecorators";
import { refreshMessageDecorations } from "@api/MessageDecorations";
import { definePluginSettings, Settings } from "@api/Settings";
import { ChannelStore, GuildStore, PermissionStore, UserStore, VoiceStateStore } from "@api/Stores";
import { Devs, EquicordDevs, PermissionsBits } from "@utils/constants";
import { t } from "@utils/i18n";
import { findChannel } from "@utils/channels";
import { confirmAction } from "@utils/modal";
import { openChannel, showToast } from "@utils/native";
import definePlugin, { OptionType } from "@utils/types";

const settings = definePluginSettings({
    showInUserProfileModal: {
        type: OptionType.BOOLEAN,
        description: "Show a user's Voice Channel indicator in their profile next to the name",
        default: true,
        onChange: () => refresh(),
    },
    showInMemberList: {
        type: OptionType.BOOLEAN,
        description: "Show a user's Voice Channel indicator in the member and DMs list",
        default: true,
        onChange: () => refresh(),
    },
    showInMessages: {
        type: OptionType.BOOLEAN,
        description: "Show a user's Voice Channel indicator in messages",
        default: true,
        onChange: () => refresh(),
    },
});

function openCall(userId: string): void {
    const user = UserStore.getUser(userId);
    const displayName = user?.global_name || user?.username || userId;
    const vs = VoiceStateStore.getVoiceStateForUser(userId);
    if (!vs?.channel_id) {
        showToast?.(t("{} is not in a voice channel now.", displayName), "info");
        return;
    }
    const channelId = String(vs.channel_id);
    const ch = findChannel(channelId);
    const guild = vs.guild_id ? GuildStore.getGuild(String(vs.guild_id)) : undefined;
    const occupants = VoiceStateStore.getVoiceStatesForChannel(channelId);
    const occupantNames = occupants
        .slice(0, 13)
        .map(o => {
            const uid = String(o?.user_id ?? o?.id ?? "");
            const u = uid ? UserStore.getUser(uid) : undefined;
            return u?.global_name || u?.username || uid;
        })
        .filter(Boolean);
    const overflow = occupants.length > 13 ? ` +${occupants.length - 13}` : "";
    const flags: string[] = [];
    if (vs.self_mute || vs.mute) flags.push(t("Muted"));
    if (vs.self_deaf || vs.deaf) flags.push(t("Deafened"));
    if (vs.self_stream) flags.push(t("Streaming"));
    if (vs.self_video) flags.push(t("Camera on"));
    const chName = ch?.name || channelId;
    const lines = [
        `${t("Channel")}: ${chName}${guild?.name ? ` (${guild.name})` : ""}`,
        `${t("People")} (${occupants.length}): ${occupantNames.length ? `${occupantNames.join(", ")}${overflow}` : occupants.length}`,
        ...(flags.length ? [`${t("Status")}: ${flags.join(", ")}`] : []),
    ];
    confirmAction({
        title: `${displayName}: ${t("Voice Channel")}`,
        body: lines.join("\n"),
        confirmText: "Join Voice Channel",
        onConfirm() {
            if (ch && ChannelStore.getChannel(channelId) && !isPrivate(ch) && !PermissionStore.can(PermissionsBits.CONNECT, ch)) {
                showToast?.("You cannot join the user's Voice Channel", "critical");
                return;
            }
            const myId = UserStore.getCurrentUser()?.id;
            const myVs = myId ? VoiceStateStore.getVoiceStateForUser(myId) : undefined;
            sendGatewayPayload(4, {
                guild_id: vs.guild_id ?? null,
                channel_id: channelId,
                self_mute: Boolean(myVs?.self_mute),
                self_deaf: Boolean(myVs?.self_deaf),
            });
            showToast?.(t("Joining {}…", chName), "success");
        },
    });
}

const isPrivate = (channel: Record<string, any>) => channel.type === 1 || channel.type === 3;

/** The call someone is in, when you can see its channel. */
function callOf(userId: string | undefined) {
    const voice = userId ? VoiceStateStore.getVoiceStateForUser(userId) : undefined;
    if (!userId || !voice?.channel_id) return undefined;
    const channel = findChannel(voice.channel_id, refreshAll);
    if (!channel) return undefined;
    if (!isPrivate(channel) && ChannelStore.getChannel(channel.id) && !PermissionStore.can(PermissionsBits.VIEW_CHANNEL, channel) && !Settings.plugins.ShowHiddenChannels?.enabled) return undefined;
    return {
        channel,
        icon: voice.deaf || voice.self_deaf ? "icons/HeadphonesSlash.svg" : voice.mute || voice.self_mute ? "icons/MicrophoneSlash.svg" : "icons/VoiceNormal.svg",
        text: channel.name ? t("In voice: {}", `#${channel.name}`) : t("In a voice channel"),
    };
}

const refreshAll = () => refresh();

function refresh(userId?: string): void {
    refreshMemberListDecorators(userId);
    refreshMessageDecorations(userId);
}

definePlugin({
    name: "UserVoiceShow",
    description: "Shows an indicator when a user is in a Voice Channel",
    tags: ["Voice", "Appearance", "Friends"],
    authors: [Devs.Nuckyz, Devs.LordElias, EquicordDevs.omaw],
    isVencord: true,
    settings,

    renderMemberListDecorator({ user }) {
        const call = settings.store.showInMemberList ? callOf(user?.id) : undefined;
        return call ? { icon: call.icon, tooltip: call.text, onClick: () => void openChannel?.(call.channel.id, call.channel.guild_id) } : null;
    },

    renderMessageDecoration({ message }) {
        const call = settings.store.showInMessages ? callOf(message.author?.id) : undefined;
        return call ? { type: "icon", icon: call.icon, size: 16, color: "muted" } : null;
    },

    renderProfileSection: {
        render({ userId }) {
            const call = settings.store.showInUserProfileModal ? callOf(userId) : undefined;
            if (!call) return null;
            const guild = call.channel.guild_id ? GuildStore.getGuild(call.channel.guild_id)?.name : undefined;
            return {
                type: "row",
                gap: 8,
                align: "center",
                children: [
                    { type: "icon", icon: call.icon, size: 18, color: "muted" },
                    { type: "button", id: "user-voice-show", label: guild ? `${call.text} · ${guild}` : call.text, size: "small", action: `call:${userId}` },
                ],
            };
        },
    },

    gateway: {
        READY_SUPPLEMENTAL() {
            // The stores know who is in a call once this event is through.
            setTimeout(refreshAll, 500);
        },
        VOICE_STATE_UPDATE(voice: { user_id?: string; }) {
            if (typeof voice?.user_id === "string") refresh(voice.user_id);
        },
        "equicord:extension-click"(payload: { slot?: string; owner?: string; action?: string; }) {
            if (payload?.slot !== "profile_section" || payload.owner !== "UserVoiceShow" || !payload.action?.startsWith("call:")) return;
            openCall(payload.action.slice(5));
        },
    },
});
