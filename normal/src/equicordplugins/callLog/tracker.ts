/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Lógica del registro de llamadas, sin nada de Discord: se puede probar sola.

export interface VS {
    c: string;            // canal de voz
    mute: boolean;        // silenciado por un moderador
    deaf: boolean;        // ensordecido por un moderador
    selfMute: boolean;
    selfDeaf: boolean;
    selfVideo: boolean;
    selfStream: boolean;
}

export interface Who { n: string; a: string; }

export type Kind = "join" | "present" | "leave" | "move" | "flags" | "sound" | "emoji" | "gap";

export interface Ev {
    t: number;            // cuándo pasó
    k: Kind;
    g: string;            // servidor
    u?: string;           // persona
    n?: string;           // su nombre en ese momento
    a?: string;           // su foto
    c?: string;           // canal
    c2?: string;          // canal nuevo (al cambiarse)
    dur?: number;         // cuánto estuvo (ms)
    from?: number;        // desde cuándo (entrada, o inicio del rato sin Discord)
    approx?: boolean;     // la hora no es exacta porque Discord estaba cerrado
    flags?: string[];
    s?: { id: string; name: string; emoji?: string; vol: number; };
    e?: { name: string; id?: string; };
}

export interface Open { c: string; t: number; approx?: boolean; }

export const MAX_EVENTS = 8000;
export const KEEP_MS = 60 * 24 * 3600_000;

export const key = (g: string, u: string) => `${g}:${u}`;

const FLAGS: [keyof VS, string, string][] = [
    ["selfMute", "mute+", "mute-"],
    ["selfDeaf", "deaf+", "deaf-"],
    ["selfStream", "stream+", "stream-"],
    ["selfVideo", "video+", "video-"],
    ["mute", "smute+", "smute-"],
    ["deaf", "sdeaf+", "sdeaf-"],
];

export class Tracker {
    events: Ev[] = [];
    open: Record<string, Open> = {};

    push(ev: Ev) {
        this.events.push(ev);
        if (this.events.length > MAX_EVENTS) this.events.splice(0, this.events.length - MAX_EVENTS);
        return ev;
    }

    private close(g: string, u: string, t: number) {
        const o = this.open[key(g, u)];
        delete this.open[key(g, u)];
        return o;
    }

    // Una persona cambió su estado de voz. prev/next = undefined significa "no está en llamada".
    update(g: string, u: string, prev: VS | undefined, next: VS | undefined, t: number, who: Who): Ev[] {
        const out: Ev[] = [];
        const base = { g, u, n: who.n, a: who.a };

        if (!prev && next) {
            this.open[key(g, u)] = { c: next.c, t };
            out.push(this.push({ ...base, t, k: "join", c: next.c }));
        } else if (prev && !next) {
            const o = this.close(g, u, t);
            const from = o?.t ?? t;
            out.push(this.push({ ...base, t, k: "leave", c: prev.c, from, dur: t - from, approx: o?.approx }));
        } else if (prev && next && prev.c !== next.c) {
            const o = this.close(g, u, t);
            const from = o?.t ?? t;
            this.open[key(g, u)] = { c: next.c, t };
            out.push(this.push({ ...base, t, k: "move", c: prev.c, c2: next.c, from, dur: t - from, approx: o?.approx }));
        } else if (prev && next) {
            const flags = FLAGS.filter(([f]) => !!prev[f] !== !!next[f]).map(([f, on, off]) => next[f] ? on : off);
            if (flags.length) out.push(this.push({ ...base, t, k: "flags", c: next.c, flags }));
        }
        return out;
    }

    // Al abrir Discord: cierra lo que quedó abierto y anota a quien ya estaba en llamada.
    // now = quiénes están en llamada ahora; lastAlive = la última vez que Discord estuvo abierto.
    reconcile(now: Map<string, { g: string; u: string; c: string; who: Who; }>, guilds: string[], lastAlive: number | null, t: number): Ev[] {
        const out: Ev[] = [];
        const closedAt = lastAlive ?? t;

        if (lastAlive && t - lastAlive > 3 * 60_000) {
            for (const g of guilds) out.push(this.push({ t, k: "gap", g, from: lastAlive }));
        }

        for (const [k, o] of Object.entries(this.open)) {
            const [g, u] = k.split(":");
            const here = now.get(k);
            if (here && here.c === o.c) {
                // sigue en la misma llamada; si Discord estuvo cerrado, no se sabe si salió y volvió
                if (lastAlive && t - lastAlive > 3 * 60_000) o.approx = true;
                continue;
            }
            delete this.open[k];
            const last = [...this.events].reverse().find(e => e.u === u && e.g === g);
            out.push(this.push({
                t: closedAt, k: "leave", g, u, n: here?.who.n ?? last?.n, a: here?.who.a ?? last?.a,
                c: o.c, from: o.t, dur: closedAt - o.t, approx: true
            }));
        }

        for (const [k, s] of now) {
            if (this.open[k]) continue;
            this.open[k] = { c: s.c, t, approx: true };
            out.push(this.push({ t, k: "present", g: s.g, u: s.u, n: s.who.n, a: s.who.a, c: s.c, approx: true }));
        }
        return out;
    }

    prune(t: number) {
        const limit = t - KEEP_MS;
        const i = this.events.findIndex(e => e.t >= limit);
        if (i > 0) this.events.splice(0, i);
        else if (i === -1) this.events = [];
    }
}

export interface PersonSummary { u: string; n: string; a: string; ms: number; visits: number; sounds: number; inCall: boolean; approx: boolean; }

// Tiempo en llamada de cada persona entre from y to, contando también a quien sigue dentro.
export function summarize(events: Ev[], open: Record<string, Open>, guilds: Set<string>, from: number, to: number, now: number): PersonSummary[] {
    const map = new Map<string, PersonSummary>();
    const get = (e: { u: string; n?: string; a?: string; }) => {
        let p = map.get(e.u);
        if (!p) map.set(e.u, p = { u: e.u, n: e.n ?? e.u, a: e.a ?? "", ms: 0, visits: 0, sounds: 0, inCall: false, approx: false });
        if (e.n) p.n = e.n;
        if (e.a) p.a = e.a;
        return p;
    };
    const overlap = (a: number, b: number) => Math.max(0, Math.min(b, to) - Math.max(a, from));

    for (const e of events) {
        if (!e.u || !guilds.has(e.g)) continue;
        if ((e.k === "leave" || e.k === "move") && e.from != null) {
            const ms = overlap(e.from, e.t);
            if (ms > 0) {
                const p = get(e as any);
                p.ms += ms;
                if (e.approx) p.approx = true;
            }
        }
        if (e.t < from || e.t > to) continue;
        if (e.k === "join" || e.k === "present" || e.k === "move") get(e as any).visits++;
        if (e.k === "sound") get(e as any).sounds++;
    }

    for (const [k, o] of Object.entries(open)) {
        const [g, u] = k.split(":");
        if (!guilds.has(g)) continue;
        const ms = overlap(o.t, now);
        const last = [...events].reverse().find(e => e.u === u && e.g === g);
        if (ms <= 0 && !last) continue;
        const p = get({ u, n: last?.n, a: last?.a });
        p.ms += ms;
        if (to >= now) p.inCall = true;
        if (o.approx) p.approx = true;
    }
    return [...map.values()].filter(p => p.ms > 0 || p.visits > 0 || p.sounds > 0).sort((a, b) => b.ms - a.ms);
}

export function duration(ms: number) {
    const s = Math.max(0, Math.round(ms / 1000));
    const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), r = s % 60;
    if (h) return `${h} h ${m} min`;
    if (m) return `${m} min${r && m < 10 ? ` ${r} s` : ""}`;
    return `${r} s`;
}
