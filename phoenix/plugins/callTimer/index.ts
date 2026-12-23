import { refreshMemberListDecorators } from "@api/MemberListDecorators";
import { definePluginSettings } from "@api/Settings";
import { UserStore, VoiceStateStore } from "@api/Stores";
import { Devs, EquicordDevs } from "@utils/constants";
import { t } from "@utils/i18n";
import definePlugin, { OptionType } from "@utils/types";

const settings = definePluginSettings({
    format: {
        type: OptionType.SELECT,
        description: "Compact or human readable format:",
        options: [
            { label: "30:23:00:42", value: "stopwatch", default: true },
            { label: "30d 23h 00m 42s", value: "human" },
        ],
    },
    allCallTimers: {
        type: OptionType.BOOLEAN,
        description: "Add call timer to all users in a server voice channel",
        restartNeeded: false,
        default: false,
    },
    showWithoutHover: {
        type: OptionType.BOOLEAN,
        description: "Always show the timer without needing to hover",
        restartNeeded: false,
        default: false,
    },
    showRoleColor: {
        hidden: true,
        type: OptionType.BOOLEAN,
        description: "Show the user's role color (if this plugin in enabled)",
        restartNeeded: false,
        default: false,
    },
    trackSelf: {
        type: OptionType.BOOLEAN,
        description: "Also track yourself",
        restartNeeded: false,
        default: false,
    },
    showSeconds: {
        type: OptionType.BOOLEAN,
        description: "Show seconds in the timer",
        restartNeeded: false,
        default: false,
    },
    watchLargeGuilds: {
        hidden: true,
        type: OptionType.BOOLEAN,
        description: "Track users in large guilds. This may cause lag if you're in a lot of large guilds with active voice users. Tested with up to 2000 active voice users with no issues.",
        restartNeeded: false,
        default: false,
    },
    showInHoverCard: {
        type: OptionType.BOOLEAN,
        description: "Show how long a user has been connected when hovering over them in a voice channel",
        default: true,
        restartNeeded: false,
    },
});

const PANEL_TEXT = "call-timer";
const ICON = "icons/Clock.svg";

const since = new Map<string, { channelId: string; time: number; }>();
let shown = false;
let ticking: ReturnType<typeof setInterval> | undefined;
let ticks = 0;

const myId = () => UserStore.getCurrentUser()?.id as string | undefined;

function format(time: number, seconds: boolean): string {
    const total = Math.max(0, Math.floor((Date.now() - time) / 1000));
    const parts = [Math.floor(total / 86400), Math.floor(total / 3600) % 24, Math.floor(total / 60) % 60, total % 60];
    if (!seconds) parts.pop();
    if (settings.store.format === "human") {
        const text = parts.map((part, i) => part ? part + "dhms"[i] : "").filter(Boolean).join(" ");
        return text || (seconds ? "0s" : "0m");
    }
    while (parts.length > 2 && !parts[0]) parts.shift();
    return parts.map(part => String(part).padStart(2, "0")).join(":");
}

function label(): string | undefined {
    const mine = since.get(myId() ?? "");
    return mine && format(mine.time, true);
}

function drawPanelText() {
    const text = label();
    const { voicePanel } = equicord.ui;
    if (!text) {
        if (shown) voicePanel.remove(PANEL_TEXT);
    } else if (shown) voicePanel.update(PANEL_TEXT, { label: text });
    else voicePanel.add(PANEL_TEXT, { label: text });
    shown = !!text;
}

function tick() {
    drawPanelText();
    if (++ticks % 30 === 0 && settings.store.showWithoutHover) {
        for (const id of since.keys()) refreshMemberListDecorators(id);
    }
}

function setTicking() {
    const mine = since.has(myId() ?? "");
    const needed = mine || (since.size > 0 && settings.store.showWithoutHover);
    if (needed) ticking ??= setInterval(tick, 1000);
    else {
        clearInterval(ticking);
        ticking = undefined;
    }
    drawPanelText();
}

/** Discord says in seconds when somebody came in. Without it the count starts now. */
function note(id: string, channelId: string, connectedAt: unknown): boolean {
    const known = since.get(id);
    const time = typeof connectedAt === "number" && connectedAt > 0 ? connectedAt * 1000 : undefined;
    if (known?.channelId === channelId && (!time || known.time === time)) return false;
    since.set(id, { channelId, time: time ?? Date.now() });
    return true;
}

function moved(id: string, channelId: string | null | undefined, connectedAt?: unknown) {
    if (!(channelId ? note(id, channelId, connectedAt) : since.delete(id))) return;
    refreshMemberListDecorators(id);
    setTicking();
}

function noteAll() {
    for (const { user_id, channel_id, connected_at } of VoiceStateStore.voiceStates()) note(user_id, channel_id, connected_at);
    refreshMemberListDecorators();
    setTicking();
}

definePlugin({
    name: "CallTimer",
    description: "Shows how long you have been in a call, and how long others have been in theirs.",
    authors: [Devs.Ven, EquicordDevs.MaxHerbold, Devs.D3SOX],
    isVencord: true,
    isModified: true,
    tags: ["Voice", "Utility"],
    settings,

    renderMemberListDecorator({ user }) {
        const { allCallTimers, showWithoutHover, trackSelf } = settings.store;
        const entry = user && since.get(user.id);
        if (!entry || !allCallTimers || (user.id === myId() && !trackSelf)) return null;
        const text = format(entry.time, settings.store.showSeconds);
        return showWithoutHover ? { icon: ICON, text, tooltip: t("Time in this call") } : { icon: ICON, tooltip: text };
    },

    renderProfileSection: {
        render({ userId }) {
            const entry = settings.store.showInHoverCard ? since.get(userId) : undefined;
            return entry ? { type: "text", text: `${t("Time in this call")}: ${format(entry.time, true)}`, size: 13, color: "muted" } : null;
        },
    },

    gateway: {
        READY_SUPPLEMENTAL() {
            since.clear();
            // The stores know who is in a call once this event is through.
            setTimeout(noteAll, 500);
        },
        VOICE_STATE_UPDATE(state) {
            if (typeof state?.user_id === "string") moved(state.user_id, state.channel_id, state.connected_at);
        },
    },

    start() {
        noteAll();
    },

    stop() {
        clearInterval(ticking);
        ticking = undefined;
        since.clear();
        drawPanelText();
    },
});
