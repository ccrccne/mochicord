import { EquicordDevs } from "@utils/constants";
import definePlugin from "@utils/types";

// The work is native: `patches/limitless_screenshare.rs`.
definePlugin({
    name: "LimitlessScreenshare",
    description: "Lets you pick any resolution and frame rate in Discord's screen share menu.",
    tags: ["Utility", "Voice"],
    authors: [EquicordDevs.KawaiianPizza],
});
