import * as DataStore from "@api/DataStore";
import { RestAPI } from "@api/RestAPI";
import { definePluginSettings, migratePluginSettings } from "@api/Settings";
import { UserStore } from "@api/Stores";
import { Devs } from "@utils/constants";
import { t } from "@utils/i18n";
import { showToast } from "@utils/native";
import definePlugin, { OptionType } from "@utils/types";

const settings = definePluginSettings({
    reactionCount: {
        hidden: true,
        description: "Number of reactions (0-42)",
        type: OptionType.NUMBER,
        restartNeeded: true,
        default: 5,
        min: 0,
        max: 42,
    },
    frequentEmojis: {
        hidden: true,
        description: "Use frequently used emojis instead of favorite emojis",
        type: OptionType.BOOLEAN,
        restartNeeded: true,
        default: true,
    },
    rows: {
        description: "Rows of quick reactions to display",
        type: OptionType.SLIDER,
        default: 2,
        markers: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16],
        stickToMarkers: true,
    },
    columns: {
        description: "Columns of quick reactions to display",
        type: OptionType.SLIDER,
        default: 4,
        markers: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
        stickToMarkers: true,
    },
    compactMode: {
        hidden: true,
        description: "Scales the buttons to 75% of their original scale, whilst increasing the inner emoji to 125% scale. Emojis will be 93.75% of the original size. Recommended to have a minimum of 5 columns",
        type: OptionType.BOOLEAN,
        default: false,
    },
    scroll: {
        description: "Enable scrolling the list of emojis",
        type: OptionType.BOOLEAN,
        default: true,
    },
});

const KEY = "MoreQuickReactions_used";
const KEPT = 100;
/** Offered until enough reactions of your own are known. */
const STARTERS = ["👍", "❤️", "😂", "😭", "🔥", "✨", "😮", "🎉", "👀", "🙏", "💀", "🥺"];

/** How many times you used each emoji, by the name Discord takes in reactions. */
let used: Record<string, number> = {};

function quickEmojis(): string[] {
    const { rows, columns } = settings.store;
    const mine = Object.entries(used).sort((a, b) => b[1] - a[1]).map(([emoji]) => emoji);
    return [...new Set([...mine, ...STARTERS])].slice(0, Math.min(rows * columns, KEPT));
}

async function react(channelId: string, messageId: string, emoji: string) {
    try {
        await RestAPI.put(`/channels/${channelId}/messages/${messageId}/reactions/${encodeURIComponent(emoji)}/@me`);
    } catch {
        showToast?.(t("The reaction could not be added."), "danger");
    }
}

migratePluginSettings("MoreQuickReactions", "BetterQuickReact");

definePlugin({
    name: "MoreQuickReactions",
    description: "Improves the quick react buttons in the message context menu.",
    tags: ["Emotes", "Reactions", "Customisation", "Shortcuts"],
    authors: [Devs.Ven, Devs.Sqaaakoi, Devs.iamme],
    isVencord: true,
    isModified: true,
    settings,

    async start() {
        used = await DataStore.get<Record<string, number>>(KEY) ?? {};
    },

    contextMenus: {
        message(children, { channelId, messageId }) {
            if (!channelId || !messageId) return;
            children.push([{
                id: "more-quick-reactions",
                label: t("Quick reactions"),
                children: quickEmojis().map(emoji => ({
                    id: `more-quick-reactions-${emoji}`,
                    label: emoji.includes(":") ? `:${emoji.split(":")[0]}:` : emoji,
                    onClick: () => void react(channelId, messageId, emoji),
                })),
            }]);
        },
    },

    gateway: {
        MESSAGE_REACTION_ADD(data: Record<string, any>) {
            if (!data.emoji?.name || data.user_id !== UserStore.getCurrentUser()?.id) return;
            const emoji = data.emoji.id ? `${data.emoji.name}:${data.emoji.id}` : data.emoji.name;
            used[emoji] = (used[emoji] ?? 0) + 1;
            used = Object.fromEntries(Object.entries(used).sort((a, b) => b[1] - a[1]).slice(0, KEPT));
            void DataStore.set(KEY, used);
        },
    },
});
