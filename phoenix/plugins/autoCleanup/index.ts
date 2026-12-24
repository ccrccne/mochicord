/*
 * Mochicord, a client mod for Discord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { cleanMemory } from "@api/Performance";
import { definePluginSettings } from "@api/Settings";
import { WindowStore } from "@api/Stores";
import definePlugin, { OptionType } from "@utils/types";

const MINUTE = 60_000;

const settings = definePluginSettings({
    minutes: {
        type: OptionType.SELECT,
        description: "How often memory is cleaned",
        options: [
            { label: "Every 10 minutes", value: 10 },
            { label: "Every 30 minutes", value: 30, default: true },
            { label: "Every hour", value: 60 },
        ],
    },
});

let timer: ReturnType<typeof setInterval> | undefined;
let cleaned = 0;

function check() {
    // While you are looking at Discord it waits for the next minute.
    if (WindowStore.isFocused() || Date.now() - cleaned < Number(settings.store.minutes) * MINUTE) return;
    cleaned = Date.now();
    cleanMemory();
}

definePlugin({
    name: "AutoCleanup",
    description: "Gives back the memory Discord no longer uses, while you are in another window.",
    authors: [{ name: "ccrccne" }],
    tags: ["Utility"],
    settings,

    start() {
        cleaned = Date.now();
        timer = setInterval(check, MINUTE);
    },

    stop() {
        clearInterval(timer);
    },
});
