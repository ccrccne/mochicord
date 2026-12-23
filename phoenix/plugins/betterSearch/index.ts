import { Devs } from "@utils/constants";
import definePlugin from "@utils/types";

definePlugin({
    name: "BetterSearch",
    normalOnly: true,
    description: "Allows you to use channel message search options that aren't normally available",
    authors: [Devs.theo],
    isVencord: true,
});
