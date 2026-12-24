/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";

import type { Data } from "./tracker";

// Everybody together takes long to read and to write, and meanwhile no other plugin works. So they are kept in parts.
const WHOLE = "NameHistory_v1";
const PARTS = Array.from({ length: 100 }, (_, part) => String(part).padStart(2, "0"));
const keyOf = (part: string) => `NameHistory_v2:${part}`;
const partOf = (id: string) => id.slice(-2).padStart(2, "0");

/** How long to work before letting the other plugins go on. */
const TURN = 10;

export const pause = () => new Promise<void>(resolve => { setTimeout(resolve, 0); });

/** A pause when this turn has been long enough. */
export function turns() {
    let since = Date.now();
    return async () => {
        if (Date.now() - since < TURN) return;
        await pause();
        since = Date.now();
    };
}

/** Hands over the people that are kept, part by part, until `going` says no. */
export async function readPeople(see: (people: Data) => void, going: () => boolean = () => true) {
    const rest = turns();
    for (const part of PARTS) {
        const people = await DataStore.get<Data>(keyOf(part));
        if (!going()) return;
        if (people) see(people);
        await rest();
        if (!going()) return;
    }
    // From an older version, or a backup of one.
    const whole = await DataStore.get<Data>(WHOLE);
    if (whole && going()) see(whole);
}

export function createStore(getData: () => Data) {
    const changed = new Set<string>();

    function take(): Map<string, Data> {
        const parts = new Map<string, Data>();
        for (const part of changed) parts.set(part, {});
        changed.clear();
        const data = getData();
        for (const id in data) {
            const people = parts.get(partOf(id));
            if (people) people[id] = data[id];
        }
        return parts;
    }

    return {
        touch: (id: string) => void changed.add(partOf(id)),

        /** Writes the parts that changed, letting the other plugins work in between. */
        async save() {
            const rest = turns();
            for (const [part, people] of take()) {
                await DataStore.set(keyOf(part), people);
                await rest();
            }
        },

        /** Writes them at once, for when there is no later. */
        saveNow() {
            for (const [part, people] of take()) void DataStore.set(keyOf(part), people);
        },

        /** Moves what an older version kept together. It goes away only when all of it is in its place. */
        async split(going: () => boolean) {
            if (!(await DataStore.keys()).includes(WHOLE)) return;
            const rest = turns();
            for (const id in getData()) changed.add(partOf(id));
            for (const [part, people] of take()) {
                if (!going()) return;
                await DataStore.set(keyOf(part), people);
                await rest();
            }
            if (going()) await DataStore.del(WHOLE);
        },
    };
}
