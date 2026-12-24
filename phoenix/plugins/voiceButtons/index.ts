import { addMemberListItem } from "@api/MemberList";
import { RestAPI } from "@api/RestAPI";
import { definePluginSettings } from "@api/Settings";
import { ChannelStore, PermissionStore, UserStore, VoiceActions, VoiceStateStore } from "@api/Stores";
import { EquicordDevs, PermissionsBits } from "@utils/constants";
import { t } from "@utils/i18n";
import { confirmAction } from "@utils/modal";
import { showToast } from "@utils/native";
import { nickOf, openDm } from "@utils/people";
import { userNames } from "@utils/places";
import definePlugin, { OptionType } from "@utils/types";

const settings = definePluginSettings({
    showChatButton: { type: OptionType.BOOLEAN, default: true, description: "Whether you want to display the chat button", onChange: () => draw() },
    showMuteButton: { type: OptionType.BOOLEAN, default: true, description: "Whether you want to display the mute button", onChange: () => draw() },
    showDeafenButton: { type: OptionType.BOOLEAN, default: true, description: "Whether you want to display the deafen button", onChange: () => draw() },
    muteSoundboard: { hidden: true, type: OptionType.BOOLEAN, default: true, description: "Toggles their soundboard upon clicking deafen button." },
    disableVideo: { hidden: true, type: OptionType.BOOLEAN, default: true, description: "Toggles their video upon clicking deafen button." },
    useServer: { type: OptionType.BOOLEAN, description: "Mute and deafen others on the server when you have permission.", default: true, onChange: () => draw(), disabled() { return !this.store.showMuteButton && !this.store.showDeafenButton; } },
    serverSelf: { type: OptionType.BOOLEAN, description: "Deafen / Mute yourself on the server when using mute/deafen.", default: false, onChange: () => draw(), disabled() { return !this.store.useServer && !this.store.showMuteButton && !this.store.showDeafenButton; } },
    showButtonsSelf: {
        type: OptionType.SELECT,
        description: "Whether you want to display buttons for your own user. Same functionality as other button(s) except it'll open DMs panel and mute/deafen for yourself upon clicking button(s).",
        onChange: () => draw(),
        options: [
            { label: "Display", value: "display", default: true },
            { label: "Hide", value: "hide" },
            { label: "Disable", value: "disable" },
        ],
    },
    whichNameToShow: {
        type: OptionType.SELECT,
        description: "Choose whether to show nickname or username in tooltip.",
        onChange: () => draw(),
        options: [
            { label: "Both", value: "both", default: true },
            { label: "Global Name", value: "global" },
            { label: "Username", value: "username" },
        ],
    },
    buttonPosition: {
        type: OptionType.SELECT,
        description: "Choose where to place voice buttons in the voice user row.",
        options: [
            { label: "Left", value: "left", default: true },
            { label: "Right", value: "right" },
        ],
        onChange: () => draw(),
    },
});

const MOST_PEOPLE = 25;

let running = false;
let removeSlot: (() => void) | null = null;
let drawn = "";
let pending: ReturnType<typeof setTimeout> | undefined;

const myId = () => UserStore.getCurrentUser()?.id as string | undefined;

/** The call I am in: its channel, its server and who is there. */
function myCall() {
    const channelId = VoiceStateStore.getVoiceStateForUser(myId() ?? "")?.channel_id as string | undefined;
    if (!channelId) return undefined;
    const channel = ChannelStore.getChannel(channelId);
    return { channel, guildId: channel?.guild_id as string | undefined, states: VoiceStateStore.getVoiceStatesForChannel(channelId) };
}

type Call = NonNullable<ReturnType<typeof myCall>>;

function onServer({ guildId, channel }: Call, userId: string, deafen: boolean): boolean {
    const { useServer, serverSelf } = settings.store;
    return Boolean(guildId && useServer && (userId !== myId() || serverSelf)
        && PermissionStore.can(deafen ? PermissionsBits.DEAFEN_MEMBERS : PermissionsBits.MUTE_MEMBERS, channel));
}

function displayName(guildId: string | undefined, userId: string): string {
    const username = UserStore.getUser(userId)?.username as string | undefined;
    const name = guildId && nickOf(guildId, userId) || userNames(userId)[0] || username || t("Someone");
    const { whichNameToShow } = settings.store;
    if (whichNameToShow === "username") return username ?? name;
    return whichNameToShow === "both" && username && username !== name ? `${name} (${username})` : name;
}

function personRow(call: Call, state: Record<string, any>): Equicord.UiNode {
    const { store } = settings;
    const userId = String(state.user_id);
    const self = userId === myId();
    const buttons: Equicord.UiNode[] = [];
    const add = (action: string, icon: string, tooltip: string, active = false) => buttons.push({
        type: "button", id: `${action}-${userId}`, label: "", icon, tooltip, active, variant: "secondary", size: "small",
        disabled: self && store.showButtonsSelf === "disable", action: `${action}:${userId}`,
    });
    if (!self || store.showButtonsSelf !== "hide") {
        if (store.showChatButton && !self) add("chat", "icons/Chat.svg", t("Open DMs"));
        if (store.showMuteButton && (self || onServer(call, userId, false))) {
            add("mute", "icons/MicrophoneSlash.svg", t("Mute / Unmute"), Boolean(state.mute || (self && state.self_mute)));
        }
        if (store.showDeafenButton && (self || onServer(call, userId, true))) {
            add("deafen", "icons/HeadphonesSlash.svg", t("Deafen / Undeafen"), Boolean(state.deaf || (self && state.self_deaf)));
        }
    }
    const person: Equicord.UiNode = {
        type: "row", gap: 6, align: "center", flexGrow: 1, children: [
            { type: "avatar", userId, name: userNames(userId)[0], size: 20 },
            { type: "text", text: displayName(call.guildId, userId), size: 13, flexGrow: 1 },
        ],
    };
    const actions: Equicord.UiNode = { type: "row", gap: 4, children: buttons };
    return { type: "row", gap: 6, align: "center", children: store.buttonPosition === "left" ? [actions, person] : [person, actions] };
}

function draw() {
    clearTimeout(pending);
    pending = undefined;
    if (!running) return;
    const call = myCall();
    const node: Equicord.UiNode | undefined = call && {
        type: "scroll", maxHeight: 220, gap: 4, padding: 8, children: call.states.slice(0, MOST_PEOPLE).map(state => personRow(call, state)),
    };
    const next = node ? JSON.stringify(node) : "";
    if (next === drawn) return;
    drawn = next;
    removeSlot?.();
    removeSlot = node ? addMemberListItem("voice-buttons", { header: true, node, onClick: event => act(event.action ?? "") }) : null;
}

/** The stores know about an event only once it is through, and joining a full call brings many. */
function drawSoon() {
    pending ??= setTimeout(draw, 150);
}

function act(action: string) {
    const [kind, userId] = action.split(":");
    if (kind === "chat") return void openDm(userId);
    const call = myCall();
    const state = call?.states.find(other => String(other.user_id) === userId);
    if (!call || !state || (kind !== "mute" && kind !== "deafen")) return;
    const deafen = kind === "deafen";
    if (!onServer(call, userId, deafen)) {
        if (userId !== myId()) return;
        if (deafen) VoiceActions.toggleSelfDeaf();
        else VoiceActions.toggleSelfMute();
        return;
    }
    const next = !(deafen ? state.deaf : state.mute);
    const name = displayName(call.guildId, userId);
    confirmAction({
        title: deafen ? (next ? t("Server Deafen") : t("Server Undeafen")) : next ? t("Server Mute") : t("Server Unmute"),
        body: name,
        confirmText: deafen ? (next ? t("Deafen") : t("Undeafen")) : next ? t("Mute") : t("Unmute"),
        onConfirm() {
            void RestAPI.patch({
                url: `/guilds/${call.guildId}/members/${userId}`,
                body: deafen ? { deaf: next } : { mute: next },
            }).catch(() => showToast?.(t("Could not update voice state for {}.", name), "danger"));
        },
    });
}

definePlugin({
    name: "VoiceButtons",
    description: "Quickly DM, mute, or deafen any user right from the voice-call panel.",
    tags: ["Servers", "Utility", "Voice"],
    authors: [EquicordDevs.nicola02nb, EquicordDevs.omaw],
    settings,

    gateway: {
        READY_SUPPLEMENTAL: drawSoon,
        VOICE_STATE_UPDATE: drawSoon,
    },

    start() {
        running = true;
        draw();
    },

    stop() {
        running = false;
        clearTimeout(pending);
        pending = undefined;
        removeSlot?.();
        removeSlot = null;
        drawn = "";
    },
});
