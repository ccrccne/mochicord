import { addContextMenuItem, NavContextMenuPatchCallback } from "@api/ContextMenu";
import { definePluginSettings } from "@api/Settings";
import { GuildStore, MessageStore } from "@api/Stores";
import { copyToClipboard } from "@utils/clipboard";
import { Devs } from "@utils/constants";
import { emojiMarkdown, messageExpressions } from "@utils/expressions";
import { showToast } from "@utils/native";
import definePlugin, { OptionType } from "@utils/types";

const settings = definePluginSettings({
    copyUnicode: {
        hidden: true,
        type: OptionType.BOOLEAN,
        description: "Copy the raw unicode character instead of :name: for default emojis (👽)",
        default: true,
    },
});

function copy(markdown: string): void {
    if (copyToClipboard?.(markdown)) showToast?.("Success! Copied emoji markdown.", "success");
}

const messageMenu: NavContextMenuPatchCallback = (children, { channelId, messageId }) => {
    if (!channelId || !messageId) return;
    const emojis = messageExpressions(MessageStore.getMessage(channelId, messageId)).filter(({ kind }) => kind === "emojis");
    if (!emojis.length) return;
    const row: Equicord.ContextMenuRow = { id: "vc-copy-emoji-markdown-from-message", label: "Copy Emoji Markdown" };
    if (emojis.length === 1) row.onClick = () => copy(emojiMarkdown(emojis[0]));
    else row.children = emojis.map(emoji => ({ id: `${row.id}-${emoji.id}`, label: emoji.name, onClick: () => copy(emojiMarkdown(emoji)) }));
    children.splice(-1, 0, [row]);
};

const cleanups: (() => void)[] = [];

definePlugin({
    name: "CopyEmojiMarkdown",
    description: "Allows you to copy emojis as formatted string (<:blobcatcozy:1026533070955872337>)",
    tags: ["Emotes", "Utility"],
    authors: [Devs.HappyEnderman, Devs.Vishnya],
    isVencord: true,
    settings,

    contextMenus: {
        "message": messageMenu,
    },

    start() {
        cleanups.push(addContextMenuItem("expression-picker", {
            icon: "icons/Copy.svg",
            id: "vc-copy-emoji-markdown",
            label: "Copy Emoji Markdown",
            render({ emojiId }) {
                if (!emojiId) return null;
                for (const guild of GuildStore.getGuilds()) {
                    if (!Array.isArray(guild.emojis)) continue;
                    const emoji = guild.emojis.find((item: any) => String(item?.id) === emojiId);
                    if (!emoji?.name) continue;
                    return { onClick: () => copy(emojiMarkdown({ ...emoji, id: emojiId })) };
                }
                return null;
            },
        }));
    },

    stop() {
        while (cleanups.length) cleanups.pop()?.();
    },
});
