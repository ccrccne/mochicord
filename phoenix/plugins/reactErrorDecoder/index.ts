import { Devs } from "@utils/constants";
import definePlugin from "@utils/types";

definePlugin({
    name: "ReactErrorDecoder",
    normalOnly: true,
    description: 'Replaces "Minified React Error" with the actual error.',
    tags: ["Developers"],
    authors: [Devs.Cyn, Devs.maisymoe],
    isVencord: true,
});
