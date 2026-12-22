import { addMessageDecoration, removeMessageDecoration } from "@api/MessageDecorations";
import { Devs } from "@utils/constants";
import definePlugin from "@utils/types";
import { timestampFromSnowflake } from "../shared/snowflake";

const REPLY = 19;

definePlugin({
    name: "ReplyTimestamp",
    description: "Shows a timestamp on replied-message previews",
    tags: ["Chat", "Appearance"],
    authors: [Devs.Kyuuhachi],
    isVencord: true,

    start() {
        addMessageDecoration("ReplyTimestamp", ({ message }) => {
            const replied = message.message_reference?.message_id;
            if (message.type !== REPLY || !/^\d{17,20}$/.test(replied ?? "") || !/^\d{17,20}$/.test(message.id)) return null;
            const sent = timestampFromSnowflake(replied);
            const sameDay = new Date(sent).toDateString() === new Date(timestampFromSnowflake(message.id)).toDateString();
            return { type: "markdown", text: `↩ <t:${Math.floor(sent / 1000)}:${sameDay ? "t" : "f"}>`, size: 12, color: "muted" };
        });
    },

    stop() {
        removeMessageDecoration("ReplyTimestamp");
    },
});
