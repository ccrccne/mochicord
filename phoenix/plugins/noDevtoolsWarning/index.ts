import { Devs } from "@utils/constants";
import definePlugin from "@utils/types";

definePlugin({
    name: "NoDevtoolsWarning",
    normalOnly: true,
    description: "Disables the 'HOLD UP' banner in the console. As a side effect, also prevents Discord from hiding your token, which prevents random logouts.",
    tags: ["Developers", "Console"],
    authors: [Devs.Ven],
    isVencord: true,
});
