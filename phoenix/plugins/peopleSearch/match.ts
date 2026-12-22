/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { plain } from "@utils/places";

// Most names are plain already, and those are much faster to clean.
const isSimple = (text: string) => /^[ -~]*$/.test(text);
const simplify = (text: string) => isSimple(text) ? text.toLowerCase() : plain(text);
const compact = (whole: string) => isSimple(whole) ? whole.replace(/[^a-z0-9]+/g, "") : whole.replace(/[^\p{L}\p{N}]+/gu, "");

/** How many letters have to change for `query` to be somewhere in `name`. */
function distance(query: string, name: string): number {
    let previous = new Array<number>(name.length + 1).fill(0);
    for (let i = 1; i <= query.length; i++) {
        const row = [i];
        for (let j = 1; j <= name.length; j++) {
            row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (query[i - 1] === name[j - 1] ? 0 : 1));
        }
        previous = row;
    }
    return Math.min(...previous);
}

/** With that few mistakes, one of the pieces of `query` has to be whole in the name. */
function pieces(query: string, mistakes: number): string[] {
    const size = Math.ceil(query.length / (mistakes + 1));
    return Array.from({ length: mistakes + 1 }, (_, index) => query.slice(index * size, (index + 1) * size)).filter(Boolean);
}

/** The letters of `query` are in `name` in the same order (lna → luna). */
function inOrder(query: string, name: string): boolean {
    let at = 0;
    for (const letter of name) if (letter === query[at] && ++at === query.length) return true;
    return false;
}

export interface Name { whole: string; letters: string; }

const known = new Map<string, Name>();

/** Cleaning a name takes longer than comparing it, so it is done once. */
export function clean(name: string): Name {
    let cleaned = known.get(name);
    if (!cleaned) {
        const whole = simplify(name);
        cleaned = { whole, letters: compact(whole) };
        if (known.size > 60_000) known.clear();
        known.set(name, cleaned);
    }
    return cleaned;
}

/** `exact` leaves out names that are only similar, which are slower to find. */
export function scorer(text: string, exact: boolean): (name: string) => number {
    const query = simplify(text.trim().replace(/^@/, ""));
    const letters = compact(query);
    const mistakes = letters.length >= 7 ? 2 : 1;
    const parts = letters.length >= 4 ? pieces(letters, mistakes) : [];
    return name => {
        const { whole, letters: short } = clean(name);
        if (!query) return 0;
        if (whole === query) return 100;
        if (whole.startsWith(query)) return 90;
        if (whole.includes(query)) return whole.split(/[^\p{L}\p{N}]+/u).some(word => word.startsWith(query)) ? 80 : 70;
        if (!letters) return 0;
        if (short.includes(letters)) return 60;
        if (exact) return 0;
        if (parts.some(part => short.includes(part)) && distance(letters, short) <= mistakes) return 45;
        return letters.length >= 3 && inOrder(letters, short) ? 30 : 0;
    };
}
