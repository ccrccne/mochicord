import { dispatchGatewayEvent } from "@api/Gateway";
import { RestAPI } from "@api/RestAPI";
import { addServerListElement } from "@api/ServerList";
import { definePluginSettings } from "@api/Settings";
import { ChannelStore, UserStore } from "@api/Stores";
import { Devs, EquicordDevs } from "@utils/constants";
import { log } from "@utils/Logger";
import { showToast } from "@utils/native";
import definePlugin, { OptionType } from "@utils/types";

const BATCH_SIZE = 100;
const BATCH_INTERVAL = 1_000;
const FALLBACK_RETRY = 60_000;
const MAX_RETRIES = 2;

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

let removeButton: (() => void) | undefined;
let activeRun: symbol | undefined;
let retryAt = 0;
/** The newest message read in each channel while the batches go out. */
const readSince = new Map<string, bigint>();

/** Phoenix clears the marks at once, without waiting for Discord to confirm each channel. */
async function clearMarks(unread: Equicord.ChannelAck[], run: symbol): Promise<void> {
    for (let i = 0, tries = 0; i < unread.length && activeRun === run;) {
        try {
            dispatchGatewayEvent("MESSAGE_ACK", { ...unread[i], mention_count: 0 });
            i++;
        } catch {
            // The queue is full, or this Discord does not take local events.
            if (++tries > 20) return;
            await sleep(100);
        }
    }
}

async function readAll(): Promise<void> {
    if (activeRun) return;
    if (Date.now() < retryAt) {
        showToast?.("Discord is rate limiting Read All. Try again shortly.");
        return;
    }

    // One question for all the direct messages instead of one for each channel.
    const direct = new Set(ChannelStore.getPrivateChannels().map(channel => channel.id));
    const unread = equicord.stores.unreadChannels().filter(ack => !direct.has(ack.channel_id));
    if (!unread.length) return;
    const userId = UserStore.getCurrentUser()?.id;
    const run = activeRun = Symbol();
    let interval = BATCH_INTERVAL;
    let paused = false;
    readSince.clear();
    void clearMarks(unread, run);
    try {
        for (let i = 0; i < unread.length; i += BATCH_SIZE) {
            const snapshot = unread.slice(i, i + BATCH_SIZE);
            for (let attempt = 0; ; attempt++) {
                if (activeRun !== run || UserStore.getCurrentUser()?.id !== userId) return;
                const batch = snapshot.filter(ack => (readSince.get(ack.channel_id) ?? 0n) <= BigInt(ack.message_id));
                if (!batch.length) break;
                try {
                    const { headers } = await RestAPI.post({
                        url: "/read-states/ack-bulk",
                        body: { read_states: batch.map(ack => ({ ...ack, read_state_type: 0 })) },
                        failImmediatelyWhenRateLimited: true,
                    });
                    if (activeRun !== run) return;
                    if (i + BATCH_SIZE < unread.length) {
                        const reset = headers["x-ratelimit-remaining"] === "0"
                            ? Number(headers["x-ratelimit-reset-after"]) * 1000 : 0;
                        await sleep(Math.max(interval, Number.isFinite(reset) ? reset : 0));
                    }
                    break;
                } catch (error) {
                    if (activeRun !== run) return;
                    const response = error as {
                        status?: number;
                        body?: { retry_after?: number };
                        headers?: Record<string, string>;
                    };
                    if (response.status !== 429) throw error;
                    const seconds = Number(response.body?.retry_after ?? response.headers?.["retry-after"]);
                    const delay = Number.isFinite(seconds) && seconds > 0
                        ? Math.ceil(seconds * 1000) : FALLBACK_RETRY * 2 ** attempt;
                    retryAt = Date.now() + delay;
                    log.warn(`Read All was rate limited on batch ${i / BATCH_SIZE + 1} of ${Math.ceil(unread.length / BATCH_SIZE)}. Retry delay ${delay} ms.`);
                    if (attempt >= MAX_RETRIES || delay > 2_147_483_647) {
                        showToast?.("Discord is still rate limiting Read All. Some messages may remain unread.");
                        return;
                    }
                    if (!paused) showToast?.("Read All will resume automatically after Discord's rate limit.");
                    paused = true;
                    interval = Math.min(interval * 2, 8_000);
                    await sleep(delay);
                }
            }
        }
    } catch (error) {
        log.warn(`Read All failed (${(error as { status?: number }).status ?? "request error"}).`);
        showToast?.("Could not mark all messages as read.");
    } finally {
        if (activeRun === run) activeRun = undefined;
    }
}

function mountButton(compact: boolean): void {
    removeButton?.();
    removeButton = addServerListElement("read-all", {
        icon: compact ? undefined : "icons/DoubleCheckmark.svg",
        label: "Read All",
        tooltip: "Read All",
        showLabel: compact,
        color: "default",
        onClick: readAll,
    });
}

const settings = definePluginSettings({
    compact: {
        type: OptionType.BOOLEAN,
        default: false,
        description: "Show a small text button instead of a server list icon",
        onChange(value) {
            if (removeButton) mountButton(Boolean(value));
        },
    },
});

definePlugin({
    name: "ReadAllNotificationsButton",
    description: "Read all server notifications with a single button click!",
    authors: [Devs.kemo, EquicordDevs.KrystalSkull],
    isVencord: true,
    tags: ["Notifications", "Shortcuts"],
    settings,

    gateway: {
        MESSAGE_ACK({ channel_id, message_id }: { channel_id?: string; message_id?: string; }) {
            if (activeRun && channel_id && message_id) readSince.set(channel_id, BigInt(message_id));
        },
    },

    start() {
        mountButton(Boolean(settings.store.compact));
    },

    stop() {
        activeRun = undefined;
        removeButton?.();
        removeButton = undefined;
    },
});
