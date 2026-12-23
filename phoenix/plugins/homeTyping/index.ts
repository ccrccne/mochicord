import { Devs } from "@utils/constants";
import definePlugin from "@utils/types";

definePlugin({
    name: "HomeTyping",
    normalOnly: true,
    description: "Changes the home button to a typing indicator if someone in your dms is typing",
    tags: ["Chat"],
    authors: [Devs.Samwich],
});
