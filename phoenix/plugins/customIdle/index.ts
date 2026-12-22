import { sendGatewayPayload } from "@api/Gateway";
import { dismissNotice, getCurrentNotice, listNotices, showNotice } from "@api/Notices";
import { definePluginSettings } from "@api/Settings";
import { PresenceStore } from "@api/Stores";
import { Devs } from "@utils/constants";
import { t } from "@utils/i18n";
import definePlugin, { OptionType } from "@utils/types";

const settings = definePluginSettings({
    idleTimeout: {
        description: "Minutes before Discord goes idle (0 to disable auto-idle)",
        type: OptionType.SLIDER,
        markers: [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60],
        stickToMarkers: false,
        default: 10,
        restartNeeded: true,
    },
    remainInIdle: {
        description: "When you come back to Discord, remain idle until you confirm you want to go online",
        type: OptionType.BOOLEAN,
        default: true,
        onChange(enabled) {
            if (!enabled) {
                reset();
            }
        },
    },
});

const BACK_ONLINE_MESSAGE = "Welcome back! Your friends still see you as idle. Click the button to go online, or the X to stay idle.";

let idleSince: number | null = null;
let remainNoticeId: string | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;

function reset(): void {
    idleSince = null;
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
    if (remainNoticeId) dismissNotice(remainNoticeId);
    remainNoticeId = null;
}

function sendStatus(status: "online" | "idle", since: number | null): void {
    const current = PresenceStore.getStatus();
    // Someone who chose to be invisible or not to be disturbed stays that way.
    if (["invisible", "offline", "dnd"].includes(current?.status)) return;
    try {
        sendGatewayPayload(3, {
            status,
            since,
            activities: Array.isArray(current?.activities) ? current.activities : [],
            afk: status === "idle",
        });
    } catch {}
}

function confirmBackOnline(): void {
    reset();
    sendStatus("online", null);
}

definePlugin({
    name: "CustomIdle",
    description: "Allows you to set the time before Discord goes idle (or disable auto-idle)",
    tags: ["Activity", "Customisation"],
    authors: [Devs.newwares],
    isVencord: true,
    settings,

    start: reset,
    stop: reset,

    gatewaySendBefore: {
        PRESENCE_UPDATE(d: Record<string, any>) {
            if (!d || typeof d !== "object") return;

            // Discord going idle by itself says since when. afk alone only means that phone notifications start,
            // and an idle status without a time was chosen by hand.
            if (d.status === "idle" && typeof d.since === "number" && d.since > 0) {
                const { since } = d;
                const timeout = Number(settings.store.idleTimeout ?? 10) * 60_000;
                const left = since + timeout - Date.now();
                if (timeout > 0 && left <= 0) {
                    idleSince = since;
                    return;
                }
                if (timeout > 0) {
                    idleTimer ??= setTimeout(() => {
                        idleTimer = null;
                        sendStatus("idle", since);
                    }, left);
                }
                d.status = "online";
                d.since = null;
                return d;
            }

            if (d.status !== "online") return;
            if (idleTimer) clearTimeout(idleTimer);
            idleTimer = null;
            if (idleSince === null) return;
            if (!settings.store.remainInIdle) return reset();

            // Remain in idle until confirmed
            d.status = "idle";
            d.afk = true;
            d.since = idleSince;
            const alreadyQueued =
                getCurrentNotice()?.message === t(BACK_ONLINE_MESSAGE) ||
                listNotices().some(n => n.message === t(BACK_ONLINE_MESSAGE));
            if (!remainNoticeId && !alreadyQueued) {
                remainNoticeId = showNotice({
                    message: t(BACK_ONLINE_MESSAGE),
                    buttonText: t("Exit idle"),
                    color: "DEFAULT",
                    callback: () => confirmBackOnline(),
                });
            }
            return d;
        },
    },
});
