/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";
import { addKeyListener, KeyboardEvent, removeKeyListener } from "@api/Keyboard";
import { ChannelStore, GuildStore } from "@api/Stores";
import { Devs } from "@utils/constants";
import { t } from "@utils/i18n";
import { openModal } from "@utils/modal";
import { openChannel } from "@utils/native";
import { channelName, plain } from "@utils/places";
import definePlugin from "@utils/types";

const KEY = "FrequentQuickSwitcher_visits";
const MAX_KEPT = 200;
const MAX_SHOWN = 20;

/** How often each channel was opened. */
let visits = new Map<string, number>();
let modal: Equicord.CustomModalHandle | undefined;
let query = "";

function found() {
    const wanted = plain(query.trim());
    return [...visits]
        .sort((a, b) => b[1] - a[1])
        .flatMap(([id]) => {
            const channel = ChannelStore.getChannel(id);
            if (!channel) return [];
            const guildId: string | null = channel.guild_id ?? null;
            const name = channelName(id, guildId);
            const place = guildId ? GuildStore.getGuild(guildId)?.name ?? "" : t("Direct message");
            return !wanted || plain(`${name} ${place}`).includes(wanted) ? [{ id, guildId, name, place }] : [];
        })
        .slice(0, MAX_SHOWN);
}

function body(): Equicord.UiNode {
    const channels = found();
    return {
        type: "stack", gap: 12,
        children: [
            { type: "input", id: "query", value: query, placeholder: t("Your most visited channels"), action: "query" },
            channels.length
                ? {
                    type: "scroll", id: "channels", maxHeight: 380, gap: 2,
                    children: channels.map(({ id, name, place }): Equicord.UiNode => ({
                        type: "row", gap: 10, align: "center", padding: 8, radius: 8, hover: true, action: `open:${id}`,
                        children: [
                            { type: "text", text: name, weight: 600, flexGrow: 1 },
                            { type: "text", text: place, size: 12, color: "muted" },
                        ],
                    })),
                }
                : { type: "text", text: t("The channels you open will appear here."), color: "muted" },
        ],
    };
}

function openSwitcher() {
    if (modal) return modal.close();
    query = "";
    const opened = openModal({
        title: t("Frequent channels"),
        size: "md",
        body: body(),
        onAction(action, value = "") {
            if (action === "query") {
                query = value;
                return opened.update({ body: body() });
            }
            const id = action.split(":")[1];
            const channel = found().find(entry => entry.id === id);
            if (!channel) return;
            opened.close();
            void openChannel?.(channel.id, channel.guildId);
        },
        onClose() {
            if (modal === opened) modal = undefined;
        },
    });
    modal = opened;
}

function onKeyDown(event: KeyboardEvent) {
    if (event.key.toLowerCase() !== "k" || !event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return;
    event.preventDefault();
    openSwitcher();
}

definePlugin({
    name: "FrequentQuickSwitcher",
    description: "Ctrl+K searches among the channels you open most, most visited first.",
    tags: ["Shortcuts", "Servers"],
    authors: [Devs.Samwich],

    toolboxActions: { "Frequent channels": openSwitcher },

    async start() {
        addKeyListener("keydown", onKeyDown);
        const saved = await DataStore.get<[string, number][]>(KEY);
        if (Array.isArray(saved)) visits = new Map([...saved, ...visits]);
    },

    stop() {
        removeKeyListener("keydown", onKeyDown);
        modal?.close();
        modal = undefined;
        visits.clear();
    },

    gateway: {
        "equicord:channel-select"({ channelId }: { channelId?: string; }) {
            if (!channelId) return;
            visits.set(channelId, (visits.get(channelId) ?? 0) + 1);
            visits = new Map([...visits].sort((a, b) => b[1] - a[1]).slice(0, MAX_KEPT));
            void DataStore.set(KEY, [...visits]);
        },
    },
});
