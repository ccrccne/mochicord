import { addMessageDecoration, refreshMessageDecorations, removeMessageDecoration } from "@api/MessageDecorations";
import { definePluginSettings } from "@api/Settings";
import { Devs, EquicordDevs } from "@utils/constants";
import { t } from "@utils/i18n";
import { getDebugInfo, replaceMessageTimes, openExternal } from "@utils/native";
import definePlugin, { OptionType } from "@utils/types";
import { timestampFromSnowflake } from "../shared/snowflake";

interface TimeFormatMeta {
    key: keyof TimestampFormats;
    name: string;
    description: string;
    default: string;
    offset: number;
}

interface TimestampFormats {
    cozyFormat: string;
    compactFormat: string;
    tooltipFormat: string;
    sameDayFormat: string;
    lastDayFormat: string;
    lastWeekFormat: string;
    sameElseFormat: string;
}

const DAY_OLD = -86_400_000;
const WEEK_OLD = DAY_OLD * 6;
const MONTH_OLD = DAY_OLD * 31;

const TIME_FORMATS: readonly TimeFormatMeta[] = [
    { key: "cozyFormat", name: "Cozy mode", description: "Time format to use in messages on cozy mode", default: "[calendar]", offset: 0 },
    { key: "compactFormat", name: "Compact mode", description: "Time format on compact mode", default: "LT", offset: 0 },
    { key: "tooltipFormat", name: "Tooltip", description: "Time format to use on tooltips", default: "LLLL • [relative]", offset: 0 },
    { key: "sameDayFormat", name: "Same day", description: "[calendar] format for today", default: t("[Today at] HH:mm:ss"), offset: 0 },
    { key: "lastDayFormat", name: "Last day", description: "[calendar] format for yesterday", default: t("[Yesterday at] HH:mm:ss"), offset: DAY_OLD },
    { key: "lastWeekFormat", name: "Last week", description: "[calendar] format for within the last week", default: "ddd DD.MM.YYYY HH:mm:ss", offset: WEEK_OLD },
    { key: "sameElseFormat", name: "Older date", description: "[calendar] format for older dates", default: "ddd DD.MM.YYYY HH:mm:ss", offset: MONTH_OLD },
];

const DEFAULT_FORMATS: TimestampFormats = {
    cozyFormat: "[calendar]",
    compactFormat: "LT",
    tooltipFormat: "LLLL • [relative]",
    sameDayFormat: t("[Today at] HH:mm:ss"),
    lastDayFormat: t("[Yesterday at] HH:mm:ss"),
    lastWeekFormat: "ddd DD.MM.YYYY HH:mm:ss",
    sameElseFormat: "ddd DD.MM.YYYY HH:mm:ss",
};

const DAYS_FULL = t("Sunday Monday Tuesday Wednesday Thursday Friday Saturday").split(" ");
const DAYS_SHORT = t("Sun Mon Tue Wed Thu Fri Sat").split(" ");
const MONTHS_FULL = t("January February March April May June July August September October November December").split(" ");
const MONTHS_SHORT = t("Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec").split(" ");

/** What the formats of whole dates and times stand for, in the order of the chosen language. */
const WHOLE_FORMATS: Record<string, string> = {
    LT: t("h:mm A"),
    LTS: t("h:mm:ss A"),
    L: t("MM/DD/YYYY"),
    LL: t("MMMM D, YYYY"),
    LLL: t("MMMM D, YYYY h:mm A"),
    LLLL: t("dddd, MMMM D, YYYY h:mm A"),
    l: t("M/D/YYYY"),
    ll: t("MMM D, YYYY"),
    lll: t("MMM D, YYYY h:mm A"),
    llll: t("ddd, MMM D, YYYY h:mm A"),
};

function getFormats(): TimestampFormats {
    const saved = settings.store.formats;
    const fmts = { ...DEFAULT_FORMATS };
    for (const key of Object.keys(fmts) as (keyof TimestampFormats)[]) {
        if (saved?.[key]) fmts[key] = saved[key]!;
    }
    return fmts;
}

function pad2(n: number): string {
    return String(n).padStart(2, "0");
}

function shouldFloorRelative(): boolean {
    try {
        return Boolean(getDebugInfo?.()?.enabledPlugins?.includes("DontRoundMyTimestamps"));
    } catch {
        return false;
    }
}

function formatRelative(date: Date, now = new Date()): string {
    const ms = now.getTime() - date.getTime();
    const future = ms < 0;
    const abs = Math.abs(ms);
    const round = shouldFloorRelative() ? Math.floor : Math.round;
    const seconds = round(abs / 1000);
    const minutes = round(abs / 60_000);
    const hours = round(abs / 3_600_000);
    const days = round(abs / 86_400_000);
    const months = round(abs / 86_400_000 * 4800 / 146097);
    const years = round(abs / 86_400_000 * 400 / 146097);
    const unit = seconds < 60 ? t("{} seconds", seconds)
        : minutes <= 1 ? t("a minute")
            : minutes < 60 ? t("{} minutes", minutes)
                : hours <= 1 ? t("an hour")
                    : hours < 22 ? t("{} hours", hours)
                        : days <= 1 ? t("a day")
                            : days < 26 ? t("{} days", days)
                                : months <= 1 ? t("a month")
                                    : months < 11 ? t("{} months", months)
                                        : years <= 1 ? t("a year")
                                            : t("{} years", years);
    return future ? t("in {}", unit) : t("{} ago", unit);
}

function ordinal(n: number): string {
    const mod100 = n % 100;
    if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
    switch (n % 10) {
        case 1: return `${n}st`;
        case 2: return `${n}nd`;
        case 3: return `${n}rd`;
        default: return `${n}th`;
    }
}

function formatTzOffset(d: Date, colon: boolean): string {
    const offsetMin = -d.getTimezoneOffset();
    const sign = offsetMin >= 0 ? "+" : "-";
    const abs = Math.abs(offsetMin);
    const hh = pad2(Math.floor(abs / 60));
    const mm = pad2(abs % 60);
    return colon ? `${sign}${hh}:${mm}` : `${sign}${hh}${mm}`;
}

function formatMomentRaw(d: Date, pattern: string): string {
    const year = d.getFullYear();
    const month = d.getMonth();
    const day = d.getDate();
    const dow = d.getDay();
    const h24 = d.getHours();
    const h12 = h24 % 12 || 12;
    const min = d.getMinutes();
    const sec = d.getSeconds();
    const ms = d.getMilliseconds();
    const ampm = h24 < 12 ? "AM" : "PM";

    const tokenRe = /\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|dddd|ddd|dd|Do|DD|D|HH|H|hh|h|kk|k|mm|m|ss|s|SSS|A|a|ZZ|Z|X|x/g;
    const expanded = pattern.replace(/\[[^\]]*\]|LLLL|LLL|LL|LTS|LT|L|llll|lll|ll|l/g, tok => WHOLE_FORMATS[tok] ?? tok);
    return expanded.replace(tokenRe, (tok, escaped: string | undefined) => {
        if (escaped !== undefined) return escaped;
        switch (tok) {
            case "YYYY": return String(year);
            case "YY": return String(year).slice(-2);
            case "MMMM": return MONTHS_FULL[month];
            case "MMM": return MONTHS_SHORT[month];
            case "MM": return pad2(month + 1);
            case "M": return String(month + 1);
            case "dddd": return DAYS_FULL[dow];
            case "ddd": return DAYS_SHORT[dow];
            case "dd": return DAYS_SHORT[dow].slice(0, 2);
            case "Do": return ordinal(day);
            case "DD": return pad2(day);
            case "D": return String(day);
            case "HH": return pad2(h24);
            case "H": return String(h24);
            case "hh": return pad2(h12);
            case "h": return String(h12);
            case "kk": return pad2(h24 === 0 ? 24 : h24);
            case "k": return String(h24 === 0 ? 24 : h24);
            case "mm": return pad2(min);
            case "m": return String(min);
            case "ss": return pad2(sec);
            case "s": return String(sec);
            case "SSS": return String(ms).padStart(3, "0");
            case "A": return ampm;
            case "a": return ampm.toLowerCase();
            case "Z": return formatTzOffset(d, true);
            case "ZZ": return formatTzOffset(d, false);
            case "X": return String(Math.floor(d.getTime() / 1000));
            case "x": return String(d.getTime());
            default: return tok;
        }
    });
}

function formatCalendar(date: Date, fmts: TimestampFormats, now = new Date()): string {
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfTarget = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    const dayDiff = Math.round((startOfTarget - startOfToday) / 86_400_000);
    let template: string;
    if (dayDiff === 0) template = fmts.sameDayFormat || DEFAULT_FORMATS.sameDayFormat;
    else if (dayDiff === -1) template = fmts.lastDayFormat || DEFAULT_FORMATS.lastDayFormat;
    else if (dayDiff < -1 && dayDiff >= -6) template = fmts.lastWeekFormat || DEFAULT_FORMATS.lastWeekFormat;
    else template = fmts.sameElseFormat || DEFAULT_FORMATS.sameElseFormat;
    return formatMomentRaw(date, template);
}

function formatTimestamp(date: Date, formatTemplate: string, fmts = getFormats()): string {
    return formatMomentRaw(date, formatTemplate)
        .replace("calendar", () => formatCalendar(date, fmts))
        .replace("relative", () => formatRelative(date));
}

function renderTimestamp(date: Date): string {
    const fmts = getFormats();
    return formatTimestamp(date, fmts.cozyFormat, fmts);
}

const settings = definePluginSettings({
    formats: {
        type: OptionType.COMPONENT,
        default: {} as Partial<TimestampFormats>,
        description: "Customize the timestamp formats",
        render(): Equicord.UiNode {
            const saved = settings.store.formats ?? {};
            const now = Date.now();
            const demo = [
                { offset: MONTH_OLD, text: t("This message is a month old") },
                { offset: WEEK_OLD, text: t("This message was sent in the last week") },
                { offset: DAY_OLD, text: t("This message was sent yesterday") },
                { offset: 0, text: t("Edit the formats below to see them live update here") },
            ];
            const children: Equicord.UiNode[] = [
                {
                    type: "card",
                    gap: 4,
                    padding: 10,
                    bordered: true,
                    children: demo.map(({ offset, text }) => ({
                        type: "row" as const,
                        gap: 8,
                        align: "center" as const,
                        children: [
                            { type: "text" as const, text: renderTimestamp(new Date(now + offset)), color: "muted" },
                            { type: "text" as const, text, color: "text" },
                        ],
                    })),
                },
            ];

            for (const meta of TIME_FORMATS) {
                if (meta.key === "sameDayFormat") {
                    children.push(
                        { type: "divider" },
                        { type: "heading", title: t("Calendar formats"), description: t("How to format the [calendar] value if used in the above timestamps.") },
                    );
                }
                children.push(
                    { type: "heading", title: t(meta.name), description: t(meta.description) },
                    {
                        type: "input",
                        id: `ct-${meta.key}`,
                        value: saved[meta.key] || meta.default,
                        action: `set:${meta.key}`,
                    },
                );
            }

            return { type: "stack", gap: 6, children };
        },
        onAction(action: string, value?: string) {
            if (!action.startsWith("set:") || typeof value !== "string") return;
            const key = action.slice(4) as keyof TimestampFormats;
            if (!(key in DEFAULT_FORMATS)) return;
            settings.store.formats = { ...settings.store.formats, [key]: value };
            show();
        },
    },
});

let ticking: ReturnType<typeof setInterval> | undefined;

/** Draws the times again, and keeps doing so while they say how long ago something was. */
function show() {
    clearInterval(ticking);
    ticking = [getFormats().cozyFormat, getFormats().compactFormat, getFormats().tooltipFormat].some(format => format.includes("[relative]")) ? setInterval(refreshMessageDecorations, 30_000) : undefined;
    refreshMessageDecorations();
}

definePlugin({
    name: "CustomTimestamps",
    isModified: true,
    description: "Custom timestamps on messages and tooltips",
    tags: ["Appearance", "Customisation"],
    authors: [Devs.Rini, EquicordDevs.nvhhr, EquicordDevs.Suffocate, Devs.Obsidian],
    settings,
    settingsAboutComponent: () => ({
        type: "card",
        gap: 8,
        padding: 8,
        bordered: true,
        children: [
            { type: "heading", title: t("How to use:") },
            { type: "row", children: [{ type: "button", id: "ct-moment-docs", label: t("Moment.js formatting documentation"), size: "small", action: "moment-docs" }] },
            { type: "text", text: t("Additionally you can use these in your inputs:") + "\n[calendar]: " + t("Today, yesterday or the date") + "\n[relative]: " + t("How long ago it was") },
        ],
    }),
    onAboutAction(action: string) {
        if (action === "moment-docs") openExternal?.("https://momentjs.com/docs/#/displaying/format/");
    },

    start() {
        addMessageDecoration("CustomTimestamps", ({ message }) => {
            const sent = new Date(message.timestamp ?? timestampFromSnowflake(message.id));
            const formats = getFormats();
            return {
                type: "text",
                text: renderTimestamp(sent),
                time: { compact: formatTimestamp(sent, formats.compactFormat, formats), tooltip: formatTimestamp(sent, formats.tooltipFormat, formats) },
            };
        });
        replaceMessageTimes?.(true);
        show();
    },

    stop() {
        clearInterval(ticking);
        replaceMessageTimes?.(false);
        removeMessageDecoration("CustomTimestamps");
    },
});
