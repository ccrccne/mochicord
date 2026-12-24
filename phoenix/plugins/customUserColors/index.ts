import * as DataStore from "@api/DataStore";
import { definePluginSettings } from "@api/Settings";
import { EquicordDevs } from "@utils/constants";
import { t } from "@utils/i18n";
import { openModal } from "@utils/modal";
import { setNameColors } from "@utils/native";
import definePlugin, { OptionType } from "@utils/types";

const DATASTORE_KEY = "equicord-customcolors";

let colors: Record<string, string> = {};
let active = false;

function paint() {
    if (active) setNameColors?.("CustomUserColors", { users: colors, inServers: settings.store.colorInServers });
}

function openSetColorModal(id: string): void {
    let color = colors[id] && /^[0-9a-f]{6}$/i.test(colors[id]) ? colors[id] : "05afff";
    const render = (): Equicord.UiNode => ({
        type: "stack",
        gap: 8,
        children: [
            { type: "heading", title: t("Pick a Color") },
            { type: "color", id: "cuc-color", value: `#${color}`, action: "set-color" },
        ],
    });
    const modal = openModal({
        title: t("Custom Color"),
        size: "sm",
        body: render(),
        footer: [
            { label: t("Save"), variant: "primary", action: "save" },
            { label: t("Delete Entry"), variant: "critical-primary", action: "delete" },
        ],
        onAction(action, value) {
            if (action === "set-color" && typeof value === "string") {
                const hex = value.trim().replace(/^#/, "").toLowerCase();
                if (/^[0-9a-f]{6}$/.test(hex)) color = hex;
                modal.update({ body: render() });
                return;
            }
            if (action === "save") colors[id] = color;
            else if (action === "delete") delete colors[id];
            else return;
            void DataStore.set(DATASTORE_KEY, colors);
            paint();
            modal.close();
        },
    });
}

const settings = definePluginSettings({
    colorInServers: {
        type: OptionType.BOOLEAN,
        description: "If name colors should be changed within servers",
        default: true,
        onChange: () => paint(),
    },
});

definePlugin({
    name: "CustomUserColors",
    isModified: true,
    description: "Lets you add a custom color to any user, anywhere! Highly recommend to use with typingTweaks and roleColorEverywhere",
    tags: ["Appearance", "Customisation", "Chat"],
    authors: [EquicordDevs.mochienya],
    contextMenus: {
        "user-context": (children, { userId }) => {
            if (!userId) return;
            children.push([{ id: "set-color", label: t("Set Color"), onClick: () => openSetColorModal(userId) }]);
        },
    },
    settings,

    async start() {
        active = true;
        const saved = await DataStore.get<Record<string, string>>(DATASTORE_KEY);
        if (!active) return;
        colors = saved || {};
        paint();
    },

    stop() {
        active = false;
        setNameColors?.("CustomUserColors", null);
    },
});
