import { definePluginSettings } from "@api/Settings";
import { EquicordDevs } from "@utils/constants";
import definePlugin, { OptionType } from "@utils/types";

const COLOR = /#(?:[0-9a-f]{6}|[0-9a-f]{3})(?![\w-])|\brgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)|\bhsl\(\s*\d{1,3}(?:deg)?\s*,\s*\d{1,3}%\s*,\s*\d{1,3}%\s*\)/gi;
const MAX_COLORS = 12;

const hex = (parts: number[]) => "#" + parts.map(part => Math.max(0, Math.min(255, Math.round(part))).toString(16).padStart(2, "0")).join("");

function toHex(color: string): string | undefined {
    if (color.startsWith("#")) {
        if (color.length === 7) return color.toLowerCase();
        return settings.store.enableShortHexCodes ? "#" + [...color.slice(1).toLowerCase()].map(digit => digit + digit).join("") : undefined;
    }
    const [a, b, c] = color.match(/\d+/g)!.map(Number);
    if (/^rgb/i.test(color)) return a > 255 || b > 255 || c > 255 ? undefined : hex([a, b, c]);
    if (a > 360 || b > 100 || c > 100) return undefined;
    const light = c / 100;
    const reach = b / 100 * Math.min(light, 1 - light);
    const part = (n: number) => {
        const k = (n + a / 30) % 12;
        return 255 * (light - reach * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
    };
    return hex([part(0), part(8), part(4)]);
}

const settings = definePluginSettings({
    enableShortHexCodes: {
        type: OptionType.BOOLEAN,
        description: "Enable 3 char hex-code like #39f",
        default: true,
    },
});

definePlugin({
    name: "MessageColors",
    description: "Shows the color of codes like #FF0042 below the message",
    tags: ["Appearance", "Chat"],
    authors: [EquicordDevs.Hen],
    settings,

    renderMessageAccessory({ message }) {
        if (typeof message.content !== "string") return null;
        // The ids in mentions and links are not colors.
        const text = message.content.replace(/<[^>]*>|https?:\/\/\S+/g, " ");
        const colors = new Map<string, string>();
        for (const written of text.match(COLOR) ?? []) {
            const color = toHex(written);
            if (color && !colors.has(color)) colors.set(color, written);
        }
        if (!colors.size) return null;
        return {
            type: "row", gap: 10, wrap: true,
            children: [...colors].slice(0, MAX_COLORS).map(([color, written]) => ({
                type: "row" as const, gap: 5, align: "center" as const,
                children: [
                    { type: "stack" as const, width: 16, height: 16, radius: 4, background: color, children: [] },
                    { type: "text" as const, text: written, size: 13, color: "muted" },
                ],
            })),
        };
    },
});
