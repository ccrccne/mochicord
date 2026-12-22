import { showToast } from "@utils/native";
import definePlugin from "@utils/types";

let greeted = false;

definePlugin({
    name: "MochiHola",
    description: "Muestra un saludo cuando Mochicord se conecta.",
    authors: [{ name: "ccrccne" }],
    tags: ["Utility"],
    enabledByDefault: true,

    gateway: {
        READY() {
            if (greeted) return;
            greeted = true;
            showToast?.("¡Mochicord está funcionando!", "success");
        },
    },
});
