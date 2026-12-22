import { showToast } from "@utils/native";
import definePlugin from "@utils/types";

let greeted = false;

definePlugin({
    name: "MochiHola",
    description: "Shows a greeting when Mochicord connects.",
    authors: [{ name: "ccrccne" }],
    tags: ["Utility"],
    enabledByDefault: true,

    gateway: {
        READY() {
            if (greeted) return;
            greeted = true;
            showToast?.("Mochicord is working!", "success");
        },
    },
});
