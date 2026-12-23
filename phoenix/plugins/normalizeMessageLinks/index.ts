import { Devs } from "@utils/constants";
import definePlugin from "@utils/types";

const BRANCH_LINK = /https:\/\/(?:canary|ptb)\.(discord(?:app)?\.com\/channels\/(?:\d+|@me)\/\d+)/g;

const strip = (text: string) => text.replace(BRANCH_LINK, "https://$1");

definePlugin({
    name: "NormalizeMessageLinks",
    description: "Strip canary/ptb from message links",
    authors: [Devs.bb010g],
    tags: ["Chat"],

    rewriteMessage(message) {
        if (typeof message.content !== "string") return;
        const content = strip(message.content);
        if (content !== message.content) return { ...message, content };
    },

    onBeforeMessageSend(_, message) {
        message.content = strip(message.content);
    },
});
