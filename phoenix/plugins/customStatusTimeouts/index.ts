/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { definePluginSettings } from "@api/Settings";
import { getUserSettingLazy } from "@api/UserSettings";
import { Devs, EquicordDevs } from "@utils/constants";
import { t } from "@utils/i18n";
import { showToast } from "@utils/native";
import definePlugin, { OptionType } from "@utils/types";

const settings = definePluginSettings({
    showForeverOnTop: {
        type: OptionType.BOOLEAN,
        description: "Show the Forever option at the top of the list instead of the bottom.",
        default: true,
    },
    extraSeconds: {
        type: OptionType.STRING,
        description: "Extra seconds to add, separated by a comma (e.g. 5, 10, 30)",
        default: "15, 30, 45",
    },
    extraMinutes: {
        type: OptionType.STRING,
        description: "Extra minutes to add, separated by a comma (e.g. 5, 10, 30)",
        default: "5, 10, 30",
    },
    extraHours: {
        type: OptionType.STRING,
        description: "Extra hours to add, separated by a comma (e.g. 2, 4, 6, 12)",
        default: "2, 4, 6, 12",
    },
    extraDays: {
        type: OptionType.STRING,
        description: "Extra days to add, separated by a comma (e.g. 1, 2)",
        default: "1, 2",
    },
});

const amounts = (list: string) => list.split(",").map(Number).filter(amount => Number.isFinite(amount) && amount > 0);

/** Each wait in milliseconds, shortest first. Zero is forever. */
function waits(): { label: string; ms: number; }[] {
    const { extraSeconds, extraMinutes, extraHours, extraDays, showForeverOnTop } = settings.store;
    const timed = [
        ...amounts(extraSeconds).map(n => ({ label: t("For {} seconds", n), ms: n * 1000 })),
        ...amounts(extraMinutes).map(n => ({ label: t("For {} minutes", n), ms: n * 60_000 })),
        ...amounts(extraHours).map(n => ({ label: t("For {} hours", n), ms: n * 3_600_000 })),
        ...amounts(extraDays).map(n => ({ label: t("For {} days", n), ms: n * 86_400_000 })),
    ].sort((a, b) => a.ms - b.ms);
    const forever = { label: t("Forever"), ms: 0 };
    return showForeverOnTop ? [forever, ...timed] : [...timed, forever];
}

async function setStatus(status: string, ms: number) {
    try {
        await getUserSettingLazy("status", "statusExpiresAtMs").updateSetting(ms ? String(Date.now() + ms) : "0");
        await getUserSettingLazy("status", "status").updateSetting(status);
    } catch {
        showToast?.(t("Discord did not save the change. Try again in a moment."), "danger");
    }
}

const accountMenu: NavContextMenuPatchCallback = children => {
    const statuses = [["idle", t("Idle")], ["dnd", t("Do Not Disturb")], ["invisible", t("Invisible")]];
    children.push(statuses.map(([status, label]) => ({
        id: `status-timeout-${status}`,
        label: t("{} for…", label),
        children: waits().map(({ label, ms }) => ({ id: `status-timeout-${status}-${ms}`, label, onClick: () => void setStatus(status, ms) })),
    })));
};

definePlugin({
    name: "CustomStatusTimeouts",
    description: "Adds the durations you choose to Idle, Do Not Disturb and Invisible in your account menu.",
    tags: ["Activity", "Utility"],
    authors: [EquicordDevs.Kiri, Devs.thororen],
    settings,
    contextMenus: { "account": accountMenu },
});
