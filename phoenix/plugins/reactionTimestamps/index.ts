import { EquicordDevs } from "@utils/constants";
import definePlugin from "@utils/types";

definePlugin({
    name: "ReactionTimestamps",
    normalOnly: true,
    description: "Shows each reaction time in the reaction popout.",
    authors: [EquicordDevs.Kurt],
    tags: ["Reactions", "Chat"],
});
