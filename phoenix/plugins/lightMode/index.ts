/*
 * Mochicord, a client mod for Discord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { cleanMemory, isFullscreen, pausePlugins } from "@api/Performance";
import { definePluginSettings } from "@api/Settings";
import { WindowStore } from "@api/Stores";
import definePlugin, { OptionType } from "@utils/types";

// Only what decorates the window. Alerts, privacy and everything that keeps a record goes on.
const DECORATION = [
    "CursorBuddy", "CustomTimestamps", "IrcColors", "MemberCount", "MentionAvatars", "MessagePeek", "MoreUserTags",
    "MutedServersActivityBadge", "PartyMode", "PlatformIndicators", "RoleColorEverywhere", "ServerListIndicators",
    "ShowBadgesInChat", "ShowTimeoutDuration", "Snowfall", "Timezones", "TypingIndicator", "TypingTweaks",
    "UnreadCountBadge", "UserMessagesPronouns", "UserVoiceShow", "WhoReacted", "WigglyText",
];

const CHECK_EVERY = 5_000;
const ENTER_AFTER = 10_000;
// Looking at another window for a moment does not bring everything back.
const LEAVE_AFTER = 30_000;

const settings = definePluginSettings({
    keep: {
        type: OptionType.STRING,
        description: "Plugins that are never paused, separated by commas",
        default: "",
        onChange: () => light && pause(),
    },
    clean: {
        type: OptionType.BOOLEAN,
        description: "Also give back unused memory when it starts",
        default: true,
    },
});

let timer: ReturnType<typeof setInterval> | undefined;
let light = false;
let since: number | null = null;

function pause() {
    const keep = new Set(String(settings.store.keep ?? "").toLowerCase().split(",").map(name => name.trim()));
    pausePlugins(DECORATION.filter(name => !keep.has(name.toLowerCase())));
}

function check() {
    const wanted = isFullscreen() && !WindowStore.isFocused();
    if (wanted === light) {
        since = null;
        return;
    }
    since ??= Date.now();
    if (Date.now() - since < (wanted ? ENTER_AFTER : LEAVE_AFTER)) return;
    since = null;
    light = wanted;
    if (!light) return pausePlugins([]);
    pause();
    if (settings.store.clean) cleanMemory();
}

definePlugin({
    name: "LightMode",
    description: "Pauses the plugins that only decorate Discord while a game or a video fills the screen, and brings them back after.",
    authors: [{ name: "ccrccne" }],
    tags: ["Activity", "Utility"],
    settings,

    start() {
        light = false;
        since = null;
        timer = setInterval(check, CHECK_EVERY);
    },

    // The loader brings back what was paused.
    stop() {
        clearInterval(timer);
    },
});
