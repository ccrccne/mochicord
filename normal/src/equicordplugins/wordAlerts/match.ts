/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Busca las palabras en un mensaje. No depende de Discord, así que se puede probar por separado.

// Quita tildes, letras "decoradas" (𝓼𝓸𝓻𝓽𝓮𝓸 → sorteo) y mayúsculas.
const normChar = (c: string) => c.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function parseWords(raw: string) {
    return [...new Set(
        raw.split(/[,\n]/).map(w => w.trim()).filter(Boolean)
    )];
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export interface Hit { word: string; start: number; end: number; }

/**
 * Devuelve qué palabras aparecen y en qué parte del texto original están (para resaltarlas).
 * wholeWord: "sol" no salta con "soldado".
 */
export function findWords(text: string, words: string[], wholeWord: boolean): Hit[] {
    if (!text || !words.length) return [];

    // Texto normalizado + de qué posición del original viene cada letra.
    let norm = "";
    const from: number[] = [];
    let i = 0;
    for (const ch of text) {
        const n = normChar(ch);
        for (let k = 0; k < n.length; k++) from.push(i);
        norm += n;
        i += ch.length;
    }
    from.push(text.length);

    const hits: Hit[] = [];
    for (const word of words) {
        const w = [...word].map(normChar).join("");
        if (!w) continue;
        const re = new RegExp(
            // En palabra completa también vale el plural: sorteo → sorteos, commission → commissions.
            wholeWord ? `(?<![\\p{L}\\p{N}])${escape(w)}(?:e?s)?(?![\\p{L}\\p{N}])` : escape(w),
            "gu"
        );
        for (const m of norm.matchAll(re)) {
            const s = m.index!;
            const e = s + m[0].length;
            const end = e < from.length - 1 ? from[e] : text.length;
            hits.push({ word, start: from[s], end: Math.max(end, from[s] + 1) });
        }
    }
    return hits.sort((a, b) => a.start - b.start);
}
