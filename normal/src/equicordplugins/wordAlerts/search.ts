/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Busca mensajes antiguos con la búsqueda normal de Discord, servidor por servidor y MD por MD.
// La búsqueda de Discord devuelve también los mensajes de personas bloqueadas.

import { ChannelStore, GuildStore, RestAPI } from "@webpack/common";

export interface Found {
    id: string;
    channelId: string;
    guildId: string | null;
    author: any;
    member?: any;
    content: string;
    timestamp: string;
}

export interface Progress {
    done: number;
    total: number;
    place: string;
    results: Found[];
    more: number; // mensajes que coinciden pero no se cargaron (más de 25 en un sitio)
    finished: boolean;
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function searchOne(url: string, query: string, signal: { cancelled: boolean; }) {
    for (let attempt = 0; attempt < 4 && !signal.cancelled; attempt++) {
        try {
            const res = await RestAPI.get({
                url,
                query: { content: query, include_nsfw: true },
                oldFormErrors: true
            });
            // 202 = Discord todavía está preparando la búsqueda de ese sitio.
            if (res.status === 202) {
                await sleep(Math.min((res.body?.retry_after ?? 2) * 1000, 8000));
                continue;
            }
            return res.body as { total_results: number; messages: any[][]; };
        } catch (e: any) {
            if (e?.status === 429) {
                await sleep(Math.min((e.body?.retry_after ?? 2) * 1000 + 250, 15000));
                continue;
            }
            return null; // sin permiso, servidor caído, etc.
        }
    }
    return null;
}

export async function searchEverywhere(
    query: string,
    includeDMs: boolean,
    onProgress: (p: Progress) => void,
    signal: { cancelled: boolean; }
) {
    const places: { url: string; name: string; }[] = Object.values(GuildStore.getGuilds()).map(g => ({
        url: `/guilds/${g.id}/messages/search`,
        name: g.name
    }));
    if (includeDMs) {
        for (const id of ChannelStore.getSortedPrivateChannels?.().map(c => c.id) ?? []) {
            places.push({ url: `/channels/${id}/messages/search`, name: "Mensajes directos" });
        }
    }

    const p: Progress = { done: 0, total: places.length, place: "", results: [], more: 0, finished: false };
    const seen = new Set<string>();

    for (const place of places) {
        if (signal.cancelled) return;
        p.place = place.name;
        onProgress({ ...p });

        const body = await searchOne(place.url, query, signal);
        if (signal.cancelled) return;

        if (body?.messages) {
            for (const group of body.messages) {
                const m = Array.isArray(group) ? (group.find(x => x.hit) ?? group[0]) : group;
                if (!m?.id || seen.has(m.id)) continue;
                seen.add(m.id);
                p.results.push({
                    id: m.id,
                    channelId: m.channel_id,
                    guildId: m.guild_id ?? ChannelStore.getChannel(m.channel_id)?.guild_id ?? null,
                    author: m.author,
                    member: m.member,
                    content: m.content ?? "",
                    timestamp: m.timestamp
                });
            }
            p.more += Math.max(0, (body.total_results ?? 0) - body.messages.length);
            p.results.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
        }

        p.done++;
        onProgress({ ...p });
        await sleep(400);
    }

    p.finished = true;
    onProgress({ ...p });
}
