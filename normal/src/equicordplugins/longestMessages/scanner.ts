/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Recorre los mensajes antiguos y se acuerda de por dónde iba en cada sitio,
// así la siguiente vez solo mira lo nuevo y lo que faltaba.
//  - MD y grupos: el historial del chat (100 mensajes por vez, salen los tuyos y los de la otra persona).
//  - Servidores: la búsqueda de Discord con "de: tú" (tus mensajes) y "menciona: tú" (los que te escribieron).
// Ni el historial ni la búsqueda esconden a las personas bloqueadas o ignoradas.

import { ChannelStore, GuildStore, RestAPI, UserStore } from "@webpack/common";

import { pick } from "../../mochicord/i18n";
import { cmpId } from "./store";

export interface SourceState { newest?: string; oldest?: string; complete?: boolean; failed?: boolean; }

export interface Source {
    key: string;
    name: string;
    history: boolean; // true = historial de un MD; false = búsqueda en un servidor
    url: string;
    query?: Record<string, any>;
}

export interface Progress {
    done: number;
    total: number;
    place: string;
    read: number;
    finished: boolean;
    stopped?: boolean;
}

export type Signal = { cancelled: boolean; };

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function get(url: string, query: Record<string, any>, signal: Signal): Promise<any | null> {
    for (let attempt = 0; attempt < 6 && !signal.cancelled; attempt++) {
        try {
            const res = await RestAPI.get({ url, query, oldFormErrors: true });
            // 202 = Discord todavía está preparando la búsqueda de ese servidor.
            if (res.status === 202) {
                await sleep(Math.min((res.body?.retry_after ?? 2) * 1000, 8000));
                continue;
            }
            return res.body;
        } catch (e: any) {
            if (e?.status === 429) {
                await sleep(Math.min((e.body?.retry_after ?? 2) * 1000 + 300, 30000));
                continue;
            }
            if (e?.status >= 500) { await sleep(2000); continue; }
            return null; // sin permiso, canal borrado, etc.
        }
    }
    return null;
}

function messagesOf(body: any, history: boolean): any[] | null {
    if (!body) return null;
    if (history) return Array.isArray(body) ? body : null;
    if (!Array.isArray(body.messages)) return null;
    return body.messages.map((g: any) => Array.isArray(g) ? (g.find((x: any) => x.hit) ?? g[0]) : g).filter(Boolean);
}

const minOf = (ms: any[]) => ms.reduce((a, m) => cmpId(m.id, a) < 0 ? m.id : a, ms[0].id as string);
const maxOf = (ms: any[]) => ms.reduce((a, m) => cmpId(m.id, a) > 0 ? m.id : a, ms[0].id as string);

export function buildSources(scope: string, mine: boolean, toMe: boolean): Source[] {
    const me = UserStore.getCurrentUser()?.id;
    const out: Source[] = [];

    const addDM = (id: string) => {
        const c = ChannelStore.getChannel(id);
        if (!c) return;
        const name = c.name || (c.recipients ?? []).map((r: string) => {
            const u = UserStore.getUser(r);
            return u?.globalName ?? u?.username ?? r;
        }).join(", ") || pick("Mensaje directo", "Direct message");
        out.push({ key: "c:" + id, name: (c.recipients?.length > 1 ? pick("Grupo · ", "Group · ") : pick("MD · ", "DM · ")) + name, history: true, url: `/channels/${id}/messages` });
    };
    const addGuild = (id: string) => {
        const g = GuildStore.getGuild(id);
        if (!g || !me) return;
        if (mine) out.push({ key: `g:${id}:mine`, name: g.name, history: false, url: `/guilds/${id}/messages/search`, query: { author_id: me } });
        if (toMe) out.push({ key: `g:${id}:toMe`, name: g.name + pick(" (menciones)", " (mentions)"), history: false, url: `/guilds/${id}/messages/search`, query: { mentions: me } });
    };

    const dms = () => (ChannelStore.getSortedPrivateChannels?.() ?? []).map((c: any) => c.id as string);
    const guilds = () => Object.keys(GuildStore.getGuilds());

    if (scope === "all" || scope === "dms") dms().forEach(addDM);
    if (scope === "all" || scope === "guilds") guilds().forEach(addGuild);
    if (scope.startsWith("c:")) addDM(scope.slice(2));
    if (scope.startsWith("g:")) addGuild(scope.slice(2));
    return out;
}

/** Lee un sitio. onBatch recibe cada tanda de mensajes; save se llama cuando cambia por dónde va. */
async function scanSource(src: Source, st: SourceState, signal: Signal, onBatch: (ms: any[]) => void, save: () => void) {
    const pageSize = src.history ? 100 : 25;
    const ask = (extra: Record<string, any>) => get(
        src.url,
        src.history ? { limit: 100, ...extra } : { ...src.query, include_nsfw: true, sort_by: "timestamp", sort_order: "desc", ...extra },
        signal
    );

    // 1) Lo que llegó después de la última vez.
    if (st.newest) {
        if (src.history) {
            let after = st.newest;
            while (!signal.cancelled) {
                const ms = messagesOf(await ask({ after }), true);
                if (!ms?.length) break;
                onBatch(ms);
                after = maxOf(ms);
                st.newest = after;
                save();
                if (ms.length < pageSize) break;
                await sleep(300);
            }
        } else {
            const since = st.newest;
            let top = since;
            let before: string | undefined;
            while (!signal.cancelled) {
                const ms = messagesOf(await ask(before ? { min_id: since, max_id: before } : { min_id: since }), false);
                const fresh = ms?.filter(m => cmpId(m.id, since) > 0) ?? [];
                if (!fresh.length) break;
                onBatch(fresh);
                if (cmpId(maxOf(fresh), top) > 0) top = maxOf(fresh);
                const low = minOf(fresh);
                if (before && cmpId(low, before) >= 0) break;
                before = low;
                await sleep(450);
            }
            if (!signal.cancelled) { st.newest = top; save(); }
        }
    }

    // 2) Lo más antiguo que todavía no se había leído.
    while (!st.complete && !signal.cancelled) {
        const body = await ask(st.oldest ? (src.history ? { before: st.oldest } : { max_id: st.oldest }) : {});
        if (signal.cancelled) return;
        let ms = messagesOf(body, src.history);
        if (!ms) { st.failed = true; save(); return; }
        if (st.oldest) ms = ms.filter(m => cmpId(m.id, st.oldest!) < 0);
        if (!ms.length) { st.complete = true; save(); return; }
        onBatch(ms);
        const top = maxOf(ms);
        if (!st.newest || cmpId(top, st.newest) > 0) st.newest = top;
        st.oldest = minOf(ms);
        st.failed = false;
        if (src.history && ms.length < pageSize) st.complete = true;
        save();
        await sleep(src.history ? 300 : 450);
    }
}

export async function scan(
    sources: Source[],
    states: Record<string, SourceState>,
    onBatch: (ms: any[], src: Source) => void,
    onProgress: (p: Progress) => void,
    save: () => void,
    signal: Signal
) {
    const p: Progress = { done: 0, total: sources.length, place: "", read: 0, finished: false };
    for (const src of sources) {
        if (signal.cancelled) break;
        p.place = src.name;
        onProgress({ ...p });
        const st = states[src.key] ??= {};
        await scanSource(src, st, signal, ms => {
            p.read += ms.length;
            onBatch(ms, src);
            onProgress({ ...p });
        }, save);
        if (!signal.cancelled) p.done++;
    }
    p.finished = true;
    p.stopped = signal.cancelled;
    onProgress({ ...p });
}
