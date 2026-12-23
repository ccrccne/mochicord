/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { RestAPI } from "@api/RestAPI";
import { ChannelStore } from "@api/Stores";

type Channel = Record<string, any>;

const RETRY = 15_000;

const learned = new Map<string, Channel | null>();
/** What to run when the answer about a channel is here. */
const waiting = new Map<string, Set<() => void>>();

function ask(id: string): void {
    const callbacks = waiting.get(id);
    let done = false;
    const finish = (channel?: Channel | null) => {
        if (done || !callbacks) return;
        done = true;
        if (channel === undefined) return;
        learned.set(id, channel);
        waiting.delete(id);
        for (const callback of callbacks) callback();
    };
    RestAPI.get<Channel>({ url: `/channels/${id}` })
        .then(({ body }) => finish(body ?? null))
        .catch(error => finish(error?.status === 403 || error?.status === 404 ? null : undefined));
    // Discord may not be ready to answer while it opens.
    setTimeout(() => {
        done = true;
        if (waiting.has(id)) ask(id);
    }, RETRY);
}

/**
 * A channel by its id. Phoenix opens a server without its channels until you visit it, so an unknown one is
 * asked for and `then` runs when the answer is here. `undefined` means it is not known yet, `null` that
 * the channel is gone or you cannot see it.
 */
export function findChannel(id: string | null | undefined, then?: () => void): Channel | null | undefined {
    if (!id) return null;
    const known = ChannelStore.getChannel(id) ?? learned.get(id);
    if (known !== undefined) return known;
    const callbacks = waiting.get(id);
    if (callbacks) {
        if (then) callbacks.add(then);
        return undefined;
    }
    waiting.set(id, new Set(then ? [then] : []));
    ask(id);
    return undefined;
}
