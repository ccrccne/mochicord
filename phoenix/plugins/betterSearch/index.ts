/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { ApplicationCommandInputType } from "@api/Commands";
import { RestAPI } from "@api/RestAPI";
import { ChannelStore, SelectedChannelStore } from "@api/Stores";
import { Devs } from "@utils/constants";
import { t } from "@utils/i18n";
import { openModal } from "@utils/modal";
import { formatDate, jumpTo } from "@utils/places";
import definePlugin from "@utils/types";

type Kind = "id" | "word" | "bool" | "slop" | "embed";

const FILTERS: readonly { key: string; label: string; kind: Kind; }[] = [
    { key: "replied_to_user_id", label: "Replies to this user ID", kind: "id" },
    { key: "replied_to_message_id", label: "Replies to this message ID", kind: "id" },
    { key: "mentions_role_id", label: "Mentions this role ID", kind: "id" },
    { key: "mention_everyone", label: "Mentions everyone", kind: "bool" },
    { key: "embed_type", label: "Embed type", kind: "embed" },
    { key: "embed_provider", label: "Embed provider, such as YouTube", kind: "word" },
    { key: "command_id", label: "Command ID", kind: "id" },
    { key: "command_name", label: "Command name", kind: "word" },
    { key: "slop", label: "Words allowed in between, 0 to 100", kind: "slop" },
    { key: "include_nsfw", label: "Include age-restricted channels", kind: "bool" },
];
const EMBED_TYPES = ["image", "video", "gif", "sound", "article"];
const PAGE = 25;
const EXCERPT = 300;

interface Search {
    channelId: string;
    guildId: string | null;
    content: string;
    values: Record<string, string>;
    state: "idle" | "searching" | "done" | "failed";
    total: number;
    offset: number;
    found: Record<string, any>[];
}

let modal: Equicord.CustomModalHandle | undefined;

const valid = (kind: Kind, value: string) =>
    kind === "id" ? /^\d{17,20}$/.test(value)
        : kind === "slop" ? /^\d{1,3}$/.test(value) && Number(value) <= 100
            : value !== "";

const wrong = ({ values }: Search) => FILTERS.filter(({ key, kind }) => values[key]?.trim() && !valid(kind, values[key].trim()));

function queryOf({ content, values, offset }: Search): Record<string, string | number> {
    const query: Record<string, string | number> = { sort_by: "timestamp", sort_order: "desc", offset };
    if (content.trim()) query.content = content.trim();
    for (const { key } of FILTERS) {
        const value = values[key]?.trim();
        if (value) query[key] = value;
    }
    return query;
}

async function ask(search: Search): Promise<{ total: number; found: Record<string, any>[]; }> {
    const { guildId, channelId } = search;
    const url = guildId ? `/guilds/${guildId}/messages/search` : `/channels/${channelId}/messages/search`;
    for (let attempt = 0; attempt < 6; attempt++) {
        const { status, body } = await RestAPI.get<any>({ url, query: queryOf(search) });
        // 202 means that Discord is still preparing the search of that server.
        if (status !== 202 && Array.isArray(body?.messages)) {
            const found = body.messages.map((group: any) => Array.isArray(group) ? group.find(message => message.hit) ?? group[0] : group);
            return { total: body.total_results ?? found.length, found: found.filter(Boolean) };
        }
        await new Promise<void>(resolve => setTimeout(resolve, Math.min((body?.retry_after ?? 2) * 1000, 8000)));
    }
    throw new Error("The search was never ready");
}

function filterRow({ key, label, kind }: typeof FILTERS[number], search: Search): Equicord.UiNode {
    const value = search.values[key] ?? "";
    const options = kind === "bool"
        ? [{ label: t("Yes"), value: "true" }, { label: t("No"), value: "false" }]
        : EMBED_TYPES.map(type => ({ label: type, value: type }));
    return {
        type: "stack", gap: 4, width: 330,
        children: [
            { type: "text", text: t(label), size: 12, color: "muted" },
            kind === "bool" || kind === "embed"
                ? { type: "select", id: key, value, options: [{ label: t("Any"), value: "" }, ...options], action: `set:${key}` }
                : { type: "input", id: key, value, action: `set:${key}` },
        ],
    };
}

function results(search: Search): Equicord.UiNode[] {
    if (search.state === "searching") return [{ type: "text", text: t("Searching…"), color: "muted" }];
    if (search.state === "failed") return [{ type: "text", text: t("The search did not work. Try again in a moment."), color: "danger" }];
    if (search.state === "idle") return [];
    if (!search.found.length) return [{ type: "text", text: t("No messages found."), color: "muted" }];
    return [
        { type: "text", text: t("{} messages found", search.total), size: 12, color: "muted" },
        {
            type: "scroll", id: "found", maxHeight: 300, gap: 6,
            children: search.found.map((message, index): Equicord.UiNode => ({
                type: "card", gap: 4, padding: 10, bordered: true, hover: true, action: `open:${index}`,
                children: [
                    {
                        type: "row", gap: 8, justify: "between",
                        children: [
                            { type: "text", text: message.author?.global_name || message.author?.username || t("Someone"), weight: 600 },
                            { type: "text", text: formatDate(Date.parse(message.timestamp)), size: 12, color: "muted" },
                        ],
                    },
                    { type: "text", text: String(message.content || t("No text")).slice(0, EXCERPT), size: 13 },
                ],
            })),
        },
        ...(search.total > PAGE ? [{
            type: "row" as const, gap: 8,
            children: [
                { type: "button" as const, id: "newer", label: t("Newer"), size: "small" as const, variant: "secondary" as const, disabled: search.offset === 0, action: "newer" },
                { type: "button" as const, id: "older", label: t("Older"), size: "small" as const, variant: "secondary" as const, disabled: search.offset + PAGE >= search.total, action: "older" },
            ],
        }] : []),
    ];
}

function body(search: Search): Equicord.UiNode {
    const mistakes = wrong(search);
    return {
        type: "stack", gap: 14,
        children: [
            { type: "input", id: "content", value: search.content, placeholder: t("Words to search for"), action: "content" },
            { type: "row", gap: 12, wrap: true, children: FILTERS.map(filter => filterRow(filter, search)) },
            ...mistakes.map(({ label }): Equicord.UiNode => ({ type: "text", text: t("Check this field: {}", t(label)), size: 12, color: "danger" })),
            ...results(search),
        ],
    };
}

export function openSearch() {
    const channelId = SelectedChannelStore.getChannelId();
    if (!channelId) return;
    modal?.close();
    const search: Search = {
        channelId, guildId: ChannelStore.getChannel(channelId)?.guild_id ?? null,
        content: "", values: {}, state: "idle", total: 0, offset: 0, found: [],
    };
    const redraw = () => opened.update({ body: body(search) });
    const run = async () => {
        if (search.state === "searching" || wrong(search).length) return redraw();
        search.state = "searching";
        redraw();
        try {
            Object.assign(search, await ask(search), { state: "done" });
        } catch (error) {
            console.warn("BetterSearch", error);
            search.state = "failed";
        }
        redraw();
    };
    const opened = openModal({
        title: t("Advanced search"),
        size: "lg",
        body: body(search),
        footer: [{ label: t("Search"), action: "search", variant: "primary" }],
        onAction(action, value = "") {
            const [name, detail] = action.split(":");
            if (name === "content") search.content = value;
            else if (name === "set") {
                search.values[detail] = value;
                redraw();
            } else if (name === "open") {
                const message = search.found[Number(detail)];
                opened.close();
                jumpTo({ id: message.id, channelId: message.channel_id, guildId: search.guildId });
            } else {
                search.offset = name === "older" ? search.offset + PAGE : name === "newer" ? Math.max(0, search.offset - PAGE) : 0;
                void run();
            }
        },
        onClose() {
            if (modal === opened) modal = undefined;
        },
    });
    modal = opened;
}

definePlugin({
    name: "BetterSearch",
    description: "Search messages by options Discord does not offer: replies, role mentions, embeds and commands. Type /advancedsearch.",
    authors: [Devs.theo],
    isVencord: true,
    isModified: true,
    tags: ["Chat", "Utility"],

    toolboxActions: { "Advanced search": openSearch },

    commands: [{
        name: "advancedsearch",
        description: "Search messages by replies, role mentions, embeds and commands",
        inputType: ApplicationCommandInputType.BUILT_IN,
        options: [],
        execute: () => openSearch(),
    }],

    stop() {
        modal?.close();
        modal = undefined;
    },
});
