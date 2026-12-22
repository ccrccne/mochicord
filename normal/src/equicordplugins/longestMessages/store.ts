/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Lista de mensajes largos guardada en el ordenador. No depende de Discord, así se puede probar sola.

export type Kind = "mine" | "toMe";

export interface Entry {
    id: string;
    channelId: string;
    guildId: string | null;
    authorId: string;
    authorName: string;
    avatar: string | null; // hash del avatar
    content: string;
    len: number;
    t: number;
    kind: Kind;
}

/** desc/asc = por largo; new/old = por fecha. */
export type Order = "new" | "old" | "desc" | "asc";

export interface Query {
    kind: Kind;
    order: Order;
    minLen?: number;
    text?: string;
    match?(e: Entry): boolean;
}

// Enlaces de GIF (Tenor, Giphy, Klipy o cualquier .gif) y de TikTok: no cuentan como texto.
const GIF_LINK = /<?https?:\/\/(?:[\w-]+\.)*(?:tenor\.com|giphy\.com|gph\.is|klipy\.com|tiktok\.com|tiktokv\.com|tiktok\.it)\S*|<?https?:\/\/\S+?\.gif(?:[?#]\S*)?>?(?=\s|$)/gi;

/** Caracteres de verdad, sin contar los GIF: un emoji o una letra con tilde cuentan como uno. */
export const lengthOf = (s: string | undefined | null) => Array.from((s ?? "").replace(GIF_LINK, "").trim()).length;

export const plain = (s: string) =>
    s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();

export class LongIndex {
    entries = new Map<string, Entry>();

    /**
     * perPair: cuántos se guardan como mínimo por persona en cada canal (para que filtrar por alguien
     * siempre muestre algo). global: cuántos de los más largos se guardan de cada tipo.
     */
    constructor(public perPair = 15, public global = 2500) { }

    add(e: Entry) {
        if (!e.len) return false;
        const old = this.entries.get(e.id);
        if (old && old.len === e.len && old.content === e.content) return false;
        this.entries.set(e.id, e);
        if (this.entries.size > this.global * 3 + 4000) this.prune();
        return true;
    }

    update(id: string, content: string) {
        const e = this.entries.get(id);
        if (!e || e.content === content) return false;
        const len = lengthOf(content);
        if (!len) return false;
        e.content = content;
        e.len = len;
        return true;
    }

    prune() {
        const keep = new Set<string>();
        for (const kind of ["mine", "toMe"] as Kind[]) {
            const list = [...this.entries.values()].filter(e => e.kind === kind).sort(byLen);
            const perPair = new Map<string, number>();
            list.forEach((e, i) => {
                const k = e.channelId + ":" + e.authorId;
                const n = perPair.get(k) ?? 0;
                if (i < this.global || n < this.perPair) keep.add(e.id);
                perPair.set(k, n + 1);
            });
        }
        for (const id of [...this.entries.keys()]) if (!keep.has(id)) this.entries.delete(id);
    }

    query(q: Query) {
        const text = q.text ? plain(q.text.trim()) : "";
        const out = [...this.entries.values()].filter(e =>
            e.kind === q.kind
            && e.len >= (q.minLen ?? 0)
            && (!text || plain(e.content).includes(text))
            && (!q.match || q.match(e))
        );
        if (q.order === "new" || q.order === "old") out.sort((a, b) => b.t - a.t);
        else out.sort(byLen);
        if (q.order === "asc" || q.order === "old") out.reverse();
        return out;
    }

    toJSON() { return [...this.entries.values()]; }

    load(list: Entry[] | undefined) {
        this.entries.clear();
        for (const e of list ?? []) {
            e.len = lengthOf(e.content); // por si cambió cómo se cuenta (p. ej. los GIF)
            if (e.len) this.entries.set(e.id, e);
        }
    }
}

// del más largo al más corto; si empatan, el más nuevo primero
const byLen = (a: Entry, b: Entry) => b.len - a.len || b.t - a.t;

/** Compara IDs de Discord (son números demasiado grandes para Number). */
export function cmpId(a: string, b: string) {
    if (a.length !== b.length) return a.length - b.length;
    return a < b ? -1 : a > b ? 1 : 0;
}
