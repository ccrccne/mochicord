import { definePluginSettings } from "@api/Settings";
import { Devs } from "@utils/constants";
import { setWindowName } from "@utils/native";
import definePlugin, { OptionType } from "@utils/types";

const settings = definePluginSettings({
    title: {
        type: OptionType.STRING,
        default: "Mochicord",
        description: "Window title prefix",
        onChange: (title: string) => setWindowName?.(title || null),
    },
});

definePlugin({
    name: "Title",
    description: "Replaces the window title prefix",
    tags: ["Customisation"],
    authors: [Devs.Kyuuhachi],
    settings,
    start() {
        setWindowName?.(settings.store.title || null);
    },
    stop() {
        setWindowName?.(null);
    },
});
