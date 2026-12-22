/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { PlainSettings } from "@api/Settings";
import { LocaleStore } from "@webpack/common";
import shared from "file://../../../phoenix/crates/equicord-loader/src/i18n/es.tsv";
import ownPlugins from "file://./en.tsv";
import own from "file://./es.tsv";

export const enum Language { Discord = "auto", Spanish = "es", English = "en" }

interface Table {
    exact: Map<string, string>;
    /** What comes before and after the `{}` in the text, and in its translation. */
    templates: [string, string, string, string][];
}

const newTable = (): Table => ({ exact: new Map(), templates: [] });

function add(table: Table, from: string, to: string) {
    if (!table.exact.has(from)) table.exact.set(from, to);
    const [before, after, ...rest] = from.split("{}");
    const [start, end] = to.split("{}");
    // A short start, or one in lowercase, would also match what people write.
    if (after !== undefined && !rest.length && end !== undefined && before.length > 3 && !/^\p{Ll}/u.test(before)) {
        table.templates.push([before, after, start, end]);
    }
}

let tables: { es: Table; en: Table; } | undefined;

/** Most texts are written in English, and those of our own plugins in Spanish, so the lines are read both ways. */
function getTables() {
    if (tables) return tables;
    tables = { es: newTable(), en: newTable() };
    for (const line of `${own}\n${shared}`.split(/\r?\n/)) {
        const [english, spanish] = line.split("\t").map(text => text.replaceAll("\\n", "\n"));
        if (!spanish) continue;
        add(tables.es, english, spanish);
        // Single words such as "Error" or "Chat" mean something in both languages.
        if (/\s/.test(spanish) || /[^\x20-\x7e]/.test(spanish)) add(tables.en, spanish, english);
    }
    // Texts that only our own plugins have. They are written in Spanish, so single words are safe here.
    for (const line of ownPlugins.split(/\r?\n/)) {
        const [spanish, english] = line.split("\t");
        if (english) add(tables.en, spanish, english);
    }
    return tables;
}

export function isSpanish(): boolean {
    const chosen = PlainSettings.plugins?.Settings?.language;
    if (chosen === Language.Spanish) return true;
    if (chosen === Language.English) return false;
    try {
        return LocaleStore.locale.startsWith("es");
    } catch {
        return navigator.language.startsWith("es");
    }
}

/** For texts with something in the middle, which the tables cannot match safely. */
export const pick = (spanish: string, english: string) => isSpanish() ? spanish : english;

const MAX_CACHED = 3000;
const caches = { es: new Map<string, string>(), en: new Map<string, string>() };

function lookUp(text: string, { exact, templates }: Table): string {
    const found = exact.get(text);
    if (found !== undefined) return found;
    for (const [before, after, start, end] of templates) {
        if (text.length > before.length + after.length && text.startsWith(before) && text.endsWith(after)) {
            return start + text.slice(before.length, text.length - after.length) + end;
        }
    }
    return text;
}

/** `text` in the language of the menus. The spaces around it are kept. */
export function tr(text: string): string {
    if (text.length < 2 || text.length > 600) return text;
    const language = isSpanish() ? "es" : "en";
    const cache = caches[language];
    const known = cache.get(text);
    if (known !== undefined) return known;

    const clean = text.trim();
    const translated = clean ? lookUp(clean, getTables()[language]) : clean;
    const result = translated === clean ? text : text.replace(clean, () => translated);
    if (cache.size >= MAX_CACHED) cache.clear();
    cache.set(text, result);
    return result;
}

const TEXT_PROPS = ["title", "label", "text", "description", "note", "tooltip", "tooltipText", "placeholder", "aria-label", "subtitle", "header", "confirmText", "cancelText"];

const optionLists = new WeakMap<object, { spanish: boolean; options: unknown[]; }>();

/** The same list is given back while the language does not change, so nothing is drawn again for no reason. */
function trOptions(options: any[]) {
    const spanish = isSpanish();
    const known = optionLists.get(options);
    if (known?.spanish === spanish) return known.options;
    let changed = false;
    const translated = options.map(option => {
        if (typeof option?.label !== "string") return option;
        const label = tr(option.label);
        if (label === option.label) return option;
        changed = true;
        return { ...option, label };
    });
    const result = changed ? translated : options;
    optionLists.set(options, { spanish, options: result });
    return result;
}

/** Translates what an element of our menus shows. `translate="no"` leaves alone what people wrote. */
export function trElement(args: any[]): any[] {
    const props = args[1];
    if (props?.translate === "no") return args;

    if (props) {
        let next: any;
        for (const key of TEXT_PROPS) {
            const value = props[key];
            if (typeof value !== "string") continue;
            const translated = tr(value);
            if (translated !== value) (next ??= { ...props })[key] = translated;
        }
        if (Array.isArray(props.options)) {
            const options = trOptions(props.options);
            if (options !== props.options) (next ??= { ...props }).options = options;
        }
        if (next) args[1] = next;
    }
    for (let i = 2; i < args.length; i++) {
        if (typeof args[i] === "string") args[i] = tr(args[i]);
    }
    return args;
}
