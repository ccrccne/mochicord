/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";
import { refreshMemberListDecorators } from "@api/MemberListDecorators";
import { ChannelStore, MessageStore, UserStore } from "@api/Stores";
import { t } from "@utils/i18n";
import definePlugin from "@utils/types";

const STORE_KEY = "Rachas_v1";
const KEEP_DAYS = 400;

/** For each private chat, the days you wrote (m) and the days they wrote (t), as "2026-12-22". */
interface Days { m: string[]; t: string[]; }

let data: Record<string, Days> = {};
let loading: Promise<void> | undefined;
let saveTimer: number | undefined;

const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const shift = (d: Date, days: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);
const isDm = (channelId: string) => ChannelStore.getChannel(channelId)?.type === 1;

function saveSoon() {
    saveTimer ??= setTimeout(() => {
        saveTimer = undefined;
        void DataStore.set(STORE_KEY, data);
    }, 2000);
}

function record(channelId: string, message: Record<string, any>): boolean {
    const me = UserStore.getCurrentUser()?.id;
    const when = new Date(message.timestamp ?? Date.now());
    if (!me || !message.author?.id || isNaN(when.getTime())) return false;
    const entry = data[channelId] ??= { m: [], t: [] };
    const list = message.author.id === me ? entry.m : entry.t;
    const day = dayKey(when);
    if (list.includes(day)) return false;
    list.push(day);
    list.sort();
    if (list.length > KEEP_DAYS) list.splice(0, list.length - KEEP_DAYS);
    return true;
}

async function learn(channelId: string, messages: () => Record<string, any>[]) {
    const read = loading;
    await read;
    if (!read || read !== loading || !isDm(channelId)) return;
    if (messages().map(message => record(channelId, message)).includes(true)) {
        saveSoon();
        refreshMemberListDecorators();
    }
}

/** Days in a row that both wrote, up to today or yesterday. It is pending while today is still missing. */
function streakOf(channelId: string): { count: number; pending: boolean; } {
    const entry = data[channelId];
    if (!entry) return { count: 0, pending: false };
    const both = (d: Date) => entry.m.includes(dayKey(d)) && entry.t.includes(dayKey(d));
    const today = new Date();
    const pending = !both(today);
    let count = 0;
    for (let day = pending ? shift(today, -1) : today; both(day); day = shift(day, -1)) count++;
    return { count, pending };
}

definePlugin({
    name: "Rachas",
    description: "Shows a star with the days in a row you and a friend have been writing to each other in private.",
    authors: [{ name: "ccrccne" }],
    tags: ["Friends", "Chat"],

    start() {
        loading = DataStore.get<Record<string, Days>>(STORE_KEY).then(saved => {
            data = saved ?? {};
            refreshMemberListDecorators();
        });
    },

    stop() {
        loading = undefined;
        if (saveTimer === undefined) return;
        clearTimeout(saveTimer);
        saveTimer = undefined;
        void DataStore.set(STORE_KEY, data);
    },

    gateway: {
        MESSAGE_CREATE(message: Record<string, any>) {
            if (message.channel_id && !message.guild_id) void learn(message.channel_id, () => [message]);
        },
        "equicord:messages-loaded"({ channelId }: { channelId: string; }) {
            void learn(channelId, () => MessageStore.getMessages(channelId));
        },
    },

    renderMemberListDecorator({ type, channel }) {
        if (type !== "dm" || channel?.type !== 1) return null;
        const { count, pending } = streakOf(channel.id);
        if (count < 2) return null;
        return pending
            ? { text: `⏳ ${count}`, color: "#9ca3af", tooltip: t("{}-day streak. Write to each other today to keep it!", count) }
            : { text: `⭐ ${count}`, color: "#f4b73f", tooltip: t("{}-day streak: you both wrote on each of these days", count) };
    },
});
