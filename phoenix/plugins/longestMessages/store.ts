/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { plain } from "@utils/places";

export type Kind = "mine" | "toMe";
/** By date, or by length. */
export type Order = "new" | "old" | "longest" | "shortest";

export interface Entry {
    id: string;
    channelId: string;
    guildId: string | null;
    authorId: string;
    authorName: string;
    content: string;
    length: number;
    time: number;
    kind: Kind;
}

export interface Query {
    kind: Kind;
    order: Order;
    minLength?: number;
    text?: string;
    match?(entry: Entry): boolean;
}

// GIF links (Tenor, Giphy, Klipy or any .gif) and TikTok links do not count as text.
const GIF_LINK = /<?https?:\/\/(?:[\w-]+\.)*(?:tenor\.com|giphy\.com|gph\.is|klipy\.com|tiktok\.com|tiktokv\.com|tiktok\.it)\S*|<?https?:\/\/\S+?\.gif(?:[?#]\S*)?>?(?=\s|$)/gi;

/** An emoji or a letter with an accent counts as one. */
export const lengthOf = (text: string) => Array.from(text.replace(GIF_LINK, "").trim()).length;

const longestFirst = (a: Entry, b: Entry) => b.length - a.length || b.time - a.time;
const newestFirst = (a: Entry, b: Entry) => b.time - a.time;

export class LongIndex {
    readonly entries = new Map<string, Entry>();
    readonly #plain = new WeakMap<Entry, string>();

    /** Keeps the longest `most` of each kind, and `perPerson` of everyone in each channel so a filter finds something. */
    constructor(readonly perPerson = 10, readonly most = 1500) { }

    add(entry: Entry): boolean {
        if (!entry.length || this.entries.get(entry.id)?.content === entry.content) return false;
        this.entries.set(entry.id, entry);
        if (this.entries.size > this.most * 3 + 3000) this.prune();
        return true;
    }

    /** False when the message is not here or did not change. */
    update(id: string, content: string): boolean {
        const entry = this.entries.get(id);
        const length = lengthOf(content);
        if (!entry || !length || entry.content === content) return false;
        this.entries.set(id, { ...entry, content, length });
        return true;
    }

    prune(): void {
        const keep = new Set<string>();
        for (const kind of ["mine", "toMe"]) {
            const counts = new Map<string, number>();
            const list = [...this.entries.values()].filter(entry => entry.kind === kind).sort(longestFirst);
            list.forEach((entry, index) => {
                const person = `${entry.channelId}:${entry.authorId}`;
                const count = counts.get(person) ?? 0;
                if (index < this.most || count < this.perPerson) keep.add(entry.id);
                counts.set(person, count + 1);
            });
        }
        for (const id of [...this.entries.keys()]) if (!keep.has(id)) this.entries.delete(id);
    }

    query({ kind, order, minLength = 0, text = "", match }: Query): Entry[] {
        const wanted = plain(text.trim());
        const found = [...this.entries.values()].filter(entry =>
            entry.kind === kind && entry.length >= minLength
            && (!wanted || this.#plainOf(entry).includes(wanted))
            && (!match || match(entry)));
        found.sort(order === "new" || order === "old" ? newestFirst : longestFirst);
        return order === "old" || order === "shortest" ? found.reverse() : found;
    }

    load(list: Entry[]): void {
        for (const entry of list) this.entries.set(entry.id, entry);
    }

    #plainOf(entry: Entry): string {
        let text = this.#plain.get(entry);
        if (text === undefined) this.#plain.set(entry, text = plain(entry.content));
        return text;
    }
}
