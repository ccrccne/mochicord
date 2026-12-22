/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

const translate = equicord.native.translate?.bind(equicord.native);

/** `text` in Mochicord's language, from es.tsv, with each `{}` replaced by the next value. */
export function t(text: string, ...values: (string | number)[]): string {
    const parts = (translate?.(text) ?? text).split("{}");
    return parts.reduce((out, part, index) => out + String(values[index - 1] ?? "") + part);
}
