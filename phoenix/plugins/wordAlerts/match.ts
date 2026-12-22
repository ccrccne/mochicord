/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// One letter without accents, decoration (𝓼𝓸𝓻𝓽𝓮𝓸 → sorteo) or capitals.
const normalize = (char: string) => char.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export interface Hit { word: string; start: number; end: number; }

export function parseWords(raw: string): string[] {
    return [...new Set(raw.split(/[,\n]/).map(word => word.trim()).filter(Boolean))];
}

/** Which words are in the text, and where in the original. With `wholeWord`, "sun" does not match "sunday". */
export function findWords(text: string, words: string[], wholeWord: boolean): Hit[] {
    if (!text || !words.length) return [];

    let normal = "";
    const from: number[] = []; // where each normalized letter comes from
    let position = 0;
    for (const char of text) {
        const letters = normalize(char);
        for (let i = 0; i < letters.length; i++) from.push(position);
        normal += letters;
        position += char.length;
    }
    from.push(text.length);

    const hits: Hit[] = [];
    for (const word of words) {
        const wanted = [...word].map(normalize).join("");
        if (!wanted) continue;
        const pattern = new RegExp(
            // Whole words match their plural too: commission → commissions.
            wholeWord ? `(?<![\\p{L}\\p{N}])${escape(wanted)}(?:e?s)?(?![\\p{L}\\p{N}])` : escape(wanted),
            "gu",
        );
        for (const match of normal.matchAll(pattern)) {
            const start = from[match.index];
            hits.push({ word, start, end: Math.max(from[match.index + match[0].length], start + 1) });
        }
    }
    return hits.sort((a, b) => a.start - b.start);
}
