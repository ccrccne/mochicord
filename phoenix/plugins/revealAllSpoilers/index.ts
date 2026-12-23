import { updateMessage } from "@api/MessageUpdater";
import { MessageStore } from "@api/Stores";
import { Devs } from "@utils/constants";
import definePlugin from "@utils/types";

const IS_SPOILER = 1 << 3;

function reveal(channelId: string, message: Record<string, any> | undefined): boolean {
    if (!message?.id) return false;
    const patch: Record<string, any> = {};
    if (typeof message.content === "string") {
        // Code keeps its bars, they are not a spoiler there.
        const content = message.content
            .split(/(```[\s\S]*?```|`[^`\n]+`)/)
            .map((part: string, index: number) => index % 2 ? part : part.replace(/\|\|([\s\S]+?)\|\|/g, "$1"))
            .join("");
        if (content !== message.content) patch.content = content;
    }
    const attachments: Record<string, any>[] = message.attachments ?? [];
    if (attachments.some(file => file.filename?.startsWith("SPOILER_") || (file.flags ?? 0) & IS_SPOILER)) {
        patch.attachments = attachments.map(file => ({
            ...file,
            filename: file.filename?.replace(/^SPOILER_/, ""),
            flags: (file.flags ?? 0) & ~IS_SPOILER,
        }));
    }
    return Object.keys(patch).length > 0 && updateMessage(channelId, message.id, patch);
}

definePlugin({
    name: "RevealAllSpoilers",
    description: "Reveal all spoilers in a message by Ctrl-clicking a spoiler, or in the chat with Ctrl+Shift-click",
    tags: ["Accessibility", "Chat", "Shortcuts", "Utility"],
    authors: [Devs.whqwert],
    isVencord: true,

    onMessageClick(message, channel, event) {
        if (!event.ctrlKey || event.altKey) return;
        const channelId = channel?.id ?? message.channel_id;
        const messages = event.shiftKey ? MessageStore.getMessages(channelId) : [MessageStore.getMessage(channelId, message.id) ?? message];
        let revealed = 0;
        for (const one of messages) if (reveal(channelId, one)) revealed++;
        if (revealed) event.preventDefault();
    },
});
