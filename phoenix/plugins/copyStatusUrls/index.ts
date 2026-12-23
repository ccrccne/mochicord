import { PresenceStore } from "@api/Stores";
import { copyToClipboard } from "@utils/clipboard";
import { Devs } from "@utils/constants";
import { t } from "@utils/i18n";
import { showToast } from "@utils/native";
import definePlugin from "@utils/types";

const LINK = /https?:\/\/[^\s<>]+/g;

/** The links in someone's status and activities, such as the stream they are doing. */
function statusLinks(userId: string): string[] {
    const links = new Set<string>();
    for (const activity of PresenceStore.getPresence(userId)?.activities ?? []) {
        for (const text of [activity.url, activity.state, activity.details, activity.state_url, activity.details_url]) {
            for (const link of String(text ?? "").match(LINK) ?? []) links.add(link);
        }
        if (activity.name === "Spotify" && activity.sync_id) links.add(`https://open.spotify.com/track/${activity.sync_id}`);
    }
    return [...links];
}

definePlugin({
    name: "CopyStatusUrls",
    description: "Copy the users status url when you right-click it",
    tags: ["Activity", "Utility"],
    authors: [Devs.sadan],

    contextMenus: {
        "user-context"(children, { userId }) {
            if (!userId) return;
            const links = statusLinks(userId);
            if (!links.length) return;
            children.push(links.slice(0, 4).map((link, index) => ({
                id: `copy-status-url-${index}`,
                label: links.length > 1 ? `${t("Copy status link")}: ${link.replace(/^https?:\/\/(www\.)?/, "").slice(0, 28)}` : t("Copy status link"),
                icon: "icons/Link.svg",
                onClick() {
                    if (copyToClipboard?.(link)) showToast?.(t("Link copied"), "success");
                },
            })));
        },
    },
});
