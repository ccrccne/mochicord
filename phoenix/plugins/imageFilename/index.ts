import { definePluginSettings } from "@api/Settings";
import { copyToClipboard } from "@utils/clipboard";
import { Devs } from "@utils/constants";
import { t } from "@utils/i18n";
import { showToast } from "@utils/native";
import definePlugin, { OptionType } from "@utils/types";

const settings = definePluginSettings({
    showFullUrl: {
        description: "Show the full URL of the image instead of just the file name. Always enabled for GIFs because they usually have no meaningful file name",
        type: OptionType.BOOLEAN,
        default: false,
    },
});

/** The name of a picture, or its whole link for GIFs, which rarely have a useful name. */
function describe(url: string, filename?: string): string {
    const name = filename || url.split(/[?#]/)[0].split("/").pop() || url;
    return settings.store.showFullUrl || /\.gif$/i.test(name) ? url : name;
}

function pictures(message: Record<string, any>): string[] {
    const attached = (message.attachments ?? [])
        .filter((file: any) => file.url && (file.content_type?.startsWith("image/") || file.width))
        .map((file: any) => describe(file.url, file.filename));
    const embedded = (message.embeds ?? [])
        .map((embed: any) => embed.type === "gifv" ? embed.url : (embed.image ?? (embed.type === "image" ? embed.thumbnail : undefined))?.url)
        .filter(Boolean)
        .map((url: string) => describe(url));
    return [...attached, ...embedded];
}

definePlugin({
    name: "ImageFilename",
    description: "Display the file name of images & GIFs as a tooltip when hovering over them",
    tags: ["Media", "Utility"],
    authors: [Devs.Ven],
    isVencord: true,
    settings,

    messagePopoverButton: {
        icon: "icons/Image.svg",
        render(message) {
            const names = pictures(message);
            if (!names.length) return null;
            return {
                label: names.join("\n"),
                tooltipText: names.join("\n"),
                icon: "icons/Image.svg",
                onClick() {
                    if (copyToClipboard?.(names.join("\n"))) showToast?.(t("Copied!"), "success");
                },
            };
        },
    },
});
