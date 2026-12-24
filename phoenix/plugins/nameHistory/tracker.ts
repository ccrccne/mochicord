/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Guarda la última versión conocida de cada persona y apunta lo que cambia.
// No depende de Discord, así que se puede probar por separado.

export type Kind = "username" | "globalName" | "nick" | "avatar";

export interface Change {
    t: number;
    kind: Kind;
    old: string | null;
    new: string | null;
    guildId?: string;
}

export interface Rec {
    f: number;                          // primera vez que lo vi
    u?: string;                         // nombre de usuario
    g?: string | null;                  // nombre visible
    a?: string | null;                  // foto (hash)
    n: Record<string, string | null>;   // apodo en cada servidor
    h: Change[];                        // historial, del más viejo al más nuevo
}

export type Data = Record<string, Rec>;

const MAX_CHANGES = 50;

export interface UserSeen {
    id: string;
    username?: string;
    globalName?: string | null;
    avatar?: string | null;
}

export function createTracker(onChange: (id: string) => void, now = () => Date.now()) {
    let data: Data = {};

    const rec = (id: string) => data[id] ??= { f: now(), n: {}, h: [] };

    function push(r: Rec, change: Omit<Change, "t">) {
        r.h.push({ t: now(), ...change });
        if (r.h.length > MAX_CHANGES) r.h.splice(0, r.h.length - MAX_CHANGES);
    }

    // Solo compara los datos que vienen (undefined = no lo sabemos).
    function seeUser({ id, username, globalName, avatar }: UserSeen) {
        if (!id) return;
        const r = rec(id);
        let changed = false;

        const check = (key: "u" | "g" | "a", kind: Kind, value: string | null | undefined) => {
            if (value === undefined) return;
            if (r[key] === undefined) { r[key] = value as any; changed = true; return; }
            if (r[key] === value) return;
            push(r, { kind, old: r[key] ?? null, new: value });
            r[key] = value as any;
            changed = true;
        };

        check("u", "username", username);
        check("g", "globalName", globalName);
        check("a", "avatar", avatar);
        if (changed) onChange(id);
    }

    function seeNick(guildId: string, id: string, nick: string | null | undefined) {
        if (!guildId || !id || nick === undefined) return;
        const r = rec(id);
        if (!(guildId in r.n)) { r.n[guildId] = nick; onChange(id); return; }
        if (r.n[guildId] === nick) return;
        push(r, { kind: "nick", old: r.n[guildId], new: nick, guildId });
        r.n[guildId] = nick;
        onChange(id);
    }

    // Nombres que tuvo antes y ya no usa.
    function pastNames(id: string) {
        const r = data[id];
        if (!r) return [];
        const current = new Set([r.u, r.g, ...Object.values(r.n)].filter(Boolean));
        const past = new Set<string>();
        for (const c of r.h) {
            if (c.kind !== "avatar" && c.old && !current.has(c.old)) past.add(c.old);
        }
        return [...past].reverse();
    }

    return {
        seeUser,
        seeNick,
        pastNames,
        get: (id: string) => data[id] as Rec | undefined,
        getData: () => data,
        setData: (d: Data) => { data = d ?? {}; },
        addData: (d: Data) => { Object.assign(data, d); }
    };
}

// Los objetos de usuario llegan a veces con nombres de Discord (global_name) y a veces ya convertidos (globalName).
export function fromRaw(user: any): UserSeen | null {
    if (!user?.id || user.bot) return null;
    return {
        id: user.id,
        username: user.username,
        globalName: "global_name" in user ? user.global_name : user.globalName,
        avatar: user.avatar
    };
}
