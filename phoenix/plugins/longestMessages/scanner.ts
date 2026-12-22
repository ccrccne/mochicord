/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Reads old messages and remembers how far it got in each place, so the next time it only reads what is missing.
// DMs and groups are read whole. In servers, Discord's search finds what you wrote and what mentions you.

import { RestAPI } from "@api/RestAPI";
import { GuildStore } from "@api/Stores";
import { channelName, compareIds, directChannels } from "@utils/places";

export interface SourceState { newest?: string; oldest?: string; complete?: boolean; }

export interface Source {
    key: string;
    name: string;
    guildId: string | null;
    url: string;
    query: Record<string, string | number | boolean>;
}

export interface Reading {
    cancelled: boolean;
    finished: boolean;
    done: number;
    total: number;
    place: string;
    read: number;
    saved: number;
}

type Message = Record<string, any>;

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/** The keys of a place: `c:<channel>` or `g:<server>`. */
export function sourceKeys(place: string): string[] {
    return place.startsWith("g:") ? [`${place}:mine`, `${place}:toMe`] : [place];
}

/** `place` is "all", "dms", "guilds", `c:<channel>` or `g:<server>`. */
export function buildSources(place: string, me: string): Source[] {
    const sources: Source[] = [];
    const addChannel = (id: string) => sources.push({
        key: `c:${id}`, name: channelName(id, null), guildId: null, url: `/channels/${id}/messages`, query: { limit: 100 },
    });
    const addGuild = (id: string) => {
        const name = GuildStore.getGuild(id)?.name;
        if (!name) return;
        const query = { include_nsfw: true, sort_by: "timestamp", sort_order: "desc" };
        const url = `/guilds/${id}/messages/search`;
        sources.push(
            { key: `g:${id}:mine`, name, guildId: id, url, query: { ...query, author_id: me } },
            { key: `g:${id}:toMe`, name, guildId: id, url, query: { ...query, mentions: me } },
        );
    };
    if (place === "all" || place === "dms") directChannels().forEach(addChannel);
    if (place === "all" || place === "guilds") for (const guild of GuildStore.getGuilds()) addGuild(guild.id);
    if (place.startsWith("c:")) addChannel(place.slice(2));
    if (place.startsWith("g:")) addGuild(place.slice(2));
    return sources;
}

async function ask({ url, query }: Source, extra: Record<string, string>, reading: Reading): Promise<Message[] | null> {
    for (let attempt = 0; attempt < 6 && !reading.cancelled; attempt++) {
        try {
            const { status, body } = await RestAPI.get<any>({ url, query: { ...query, ...extra } });
            if (reading.cancelled) return null;
            // 202 means that Discord is still preparing the search of that server.
            if (status === 202) {
                await sleep(Math.min((body?.retry_after ?? 2) * 1000, 8000));
                continue;
            }
            if (Array.isArray(body)) return body;
            if (!Array.isArray(body?.messages)) return null;
            return body.messages.map((group: any) => Array.isArray(group) ? group.find(message => message.hit) ?? group[0] : group).filter(Boolean);
        } catch (error: any) {
            if (error?.status === 429) await sleep(Math.min((error.body?.retry_after ?? 2) * 1000 + 300, 30000));
            else if (error?.status >= 500) await sleep(2000);
            else return null; // no permission, deleted channel
        }
    }
    return null;
}

const lowest = (messages: Message[]) => messages.map(message => message.id as string).reduce((a, b) => compareIds(b, a) < 0 ? b : a);
const highest = (messages: Message[]) => messages.map(message => message.id as string).reduce((a, b) => compareIds(b, a) > 0 ? b : a);

async function readSource(source: Source, state: SourceState, reading: Reading, found: (messages: Message[]) => void) {
    const history = source.guildId === null;
    const pause = history ? 300 : 450;

    // What came after the last time.
    if (state.newest && history) {
        while (!reading.cancelled) {
            const messages = await ask(source, { after: state.newest }, reading);
            if (!messages?.length) break;
            found(messages);
            state.newest = highest(messages);
            if (messages.length < 100) break;
            await sleep(pause);
        }
    } else if (state.newest) {
        const since: string = state.newest;
        let top = since;
        let before: string | undefined;
        while (!reading.cancelled) {
            const messages = await ask(source, before ? { min_id: since, max_id: before } : { min_id: since }, reading);
            // Without an answer the gap stays open, so the next time starts from the same message.
            if (!messages) {
                top = since;
                break;
            }
            const fresh = messages.filter(({ id }) => compareIds(id, since) > 0 && (!before || compareIds(id, before) < 0));
            if (!fresh.length) break;
            found(fresh);
            if (compareIds(highest(fresh), top) > 0) top = highest(fresh);
            before = lowest(fresh);
            await sleep(pause);
        }
        if (!reading.cancelled) state.newest = top;
    }

    // What is older than what was read.
    while (!state.complete && !reading.cancelled) {
        const { oldest } = state;
        const messages = await ask(source, oldest ? { [history ? "before" : "max_id"]: oldest } : {}, reading);
        if (!messages) return;
        const older = messages.filter(({ id }) => !oldest || compareIds(id, oldest) < 0);
        if (older.length) {
            found(older);
            state.newest ??= highest(older);
            state.oldest = lowest(older);
        }
        state.complete = !older.length || history && messages.length < 100;
        if (!state.complete) await sleep(pause);
    }
}

export async function scan(
    sources: Source[],
    states: Record<string, SourceState>,
    reading: Reading,
    found: (messages: Message[], source: Source) => void,
    changed: () => void,
): Promise<void> {
    reading.total = sources.length;
    for (const source of sources) {
        if (reading.cancelled) break;
        reading.place = source.name;
        changed();
        await readSource(source, states[source.key] ??= {}, reading, messages => {
            reading.read += messages.length;
            found(messages, source);
            changed();
        });
        if (!reading.cancelled) reading.done++;
    }
    reading.finished = true;
    changed();
}
