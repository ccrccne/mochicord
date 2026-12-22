/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { RestAPI } from "@api/RestAPI";
import { GuildStore } from "@api/Stores";
import { t } from "@utils/i18n";
import { directChannels, type MessagePlace } from "@utils/places";

export interface Found extends MessagePlace {
    author: Record<string, any>;
    content: string;
    time: number;
}

export interface Search {
    query: string;
    cancelled: boolean;
    finished: boolean;
    done: number;
    total: number;
    place: string;
    results: Found[];
    /** Matches that Discord counted but did not send, it sends 25 for each place. */
    more: number;
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

async function searchOne(url: string, search: Search): Promise<any> {
    for (let attempt = 0; attempt < 4 && !search.cancelled; attempt++) {
        try {
            const response = await RestAPI.get({ url, query: { content: search.query, include_nsfw: true } });
            // 202 means that Discord is still preparing the search of that place.
            if (response.status !== 202) return response.body;
            await sleep(Math.min(((response.body as any)?.retry_after ?? 2) * 1000, 8000));
        } catch (error: any) {
            if (error?.status !== 429) return null;
            await sleep(Math.min((error.body?.retry_after ?? 2) * 1000 + 250, 15000));
        }
    }
    return null;
}

/** Searches server by server and then chat by chat. Discord's search has blocked people's messages too. */
export async function searchEverywhere(search: Search, includeDms: boolean, changed: () => void): Promise<void> {
    const places = GuildStore.getGuilds().map(guild => ({
        url: `/guilds/${guild.id}/messages/search`, name: String(guild.name), guildId: String(guild.id) as string | null,
    }));
    if (includeDms) {
        for (const id of directChannels()) places.push({ url: `/channels/${id}/messages/search`, name: t("Direct messages"), guildId: null });
    }
    search.total = places.length;

    const seen = new Set<string>();
    for (const { url, name, guildId } of places) {
        if (search.cancelled) return;
        search.place = name;
        changed();

        const body = await searchOne(url, search);
        if (search.cancelled) return;
        if (Array.isArray(body?.messages)) {
            for (const group of body.messages) {
                const message = Array.isArray(group) ? group.find(entry => entry.hit) ?? group[0] : group;
                if (!message?.id || seen.has(message.id)) continue;
                seen.add(message.id);
                search.results.push({
                    id: message.id,
                    channelId: message.channel_id,
                    guildId,
                    author: message.author ?? {},
                    content: message.content ?? "",
                    time: Date.parse(message.timestamp),
                });
            }
            search.more += Math.max(0, (body.total_results ?? 0) - body.messages.length);
            search.results.sort((a, b) => b.time - a.time);
        }
        search.done++;
        changed();
        await sleep(400);
    }
    search.finished = true;
    changed();
}
