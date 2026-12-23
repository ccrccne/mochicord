import { saveBytes } from "@api/Files";
import { canvas, decode, encodePng, text } from "@api/Images";
import { definePluginSettings } from "@api/Settings";
import { ChannelStore, MessageStore } from "@api/Stores";
import { Devs, EquicordDevs } from "@utils/constants";
import { t } from "@utils/i18n";
import { log } from "@utils/Logger";
import { showToast } from "@utils/native";
import { avatarUrl } from "@utils/people";
import { download, Notice, sendPicture } from "@utils/pictures";
import { userNames } from "@utils/places";
import definePlugin, { OptionType } from "@utils/types";

const WIDTH = 1200;
const HEIGHT = 600;
const FADE = 280;
const TEXT_X = 540;
const TEXT_WIDTH = WIDTH - TEXT_X - 40;

const settings = definePluginSettings({
    quoteFont: {
        type: OptionType.SELECT,
        description: "Font for the quote",
        options: [
            { label: "Sans serif", value: "sans-serif", default: true },
            { label: "Serif", value: "serif" },
            { label: "Monospace", value: "monospace" },
        ],
    },
    watermark: {
        type: OptionType.STRING,
        description: "Text in the corner of the picture (32 characters at most)",
        default: "",
    },
    grayscale: {
        type: OptionType.BOOLEAN,
        description: "Make the avatar black and white",
        default: true,
    },
});

/** What the message says, without Discord's marks. */
function plainText(message: Record<string, any>): string {
    const mentions = new Map<string, string>((message.mentions ?? []).map((user: Record<string, any>) => [user.id, user.global_name || user.username]));
    return String(message.content ?? "")
        .replace(/<@!?(\d+)>/g, (_, id) => `@${mentions.get(id) ?? userNames(id)[0] ?? t("Someone")}`)
        .replace(/<#(\d+)>/g, (_, id) => `#${ChannelStore.getChannel(id)?.name ?? t("channel")}`)
        .replace(/<a?(:\w+:)\d+>/g, "$1")
        .replace(/(\*\*|__|~~|\|\||`{1,3})([\s\S]+?)\1/g, "$2")
        .trim();
}

function toGray({ data }: Equicord.ImageFrame) {
    for (let i = 0; i < data.length; i += 4) {
        data[i] = data[i + 1] = data[i + 2] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
    }
}

/** One row that goes from see-through to black, stretched over the edge of the avatar. */
function fade(): Equicord.ImageFrame {
    const data = new Uint8Array(FADE * 4);
    for (let x = 0; x < FADE; x++) data[x * 4 + 3] = Math.round(255 * x / (FADE - 1));
    return { width: FADE, height: 1, data, delay: 0 };
}

async function fitted(quote: string, font: "sans-serif" | "serif" | "monospace"): Promise<Equicord.ImageFrame> {
    let drawn!: Equicord.ImageFrame;
    for (const size of [56, 46, 38, 30, 24, 19]) {
        drawn = await text(TEXT_WIDTH, quote, { font, size, color: 0xffffffff });
        if (drawn.height <= HEIGHT - 220) break;
    }
    return drawn;
}

async function draw(message: Record<string, any>): Promise<Uint8Array> {
    const { author } = message;
    const quote = plainText(message);
    if (!quote) throw new Notice(t("That message has no text to quote."));
    if (quote.length > 900) throw new Notice(t("That message is too long for a quote."));
    const [avatar] = await decode(await download(avatarUrl(author, 512)));
    const small = await canvas(HEIGHT / 2, HEIGHT / 2, [{ image: avatar, x: 0, y: 0, width: HEIGHT / 2, height: HEIGHT / 2 }]);
    if (settings.store.grayscale) toGray(small);
    const black: Equicord.ImageFrame = { width: 1, height: 1, data: new Uint8Array([0, 0, 0, 255]), delay: 0 };
    const words = await fitted(`“${quote}”`, settings.store.quoteFont as "sans-serif");
    const name = await text(TEXT_WIDTH, `— ${userNames(author.id)[0] ?? author.global_name ?? author.username}`, { size: 28, color: 0xffffffff });
    const handle = await text(TEXT_WIDTH, `@${author.username}`, { size: 20, color: 0xa0a0a0ff });
    const top = Math.max(20, Math.round((HEIGHT - words.height - name.height - handle.height - 28) / 2));
    const at = (image: Equicord.ImageFrame, x: number, y: number) => ({ image, x, y, width: image.width, height: image.height });
    const layers = [
        { image: black, x: 0, y: 0, width: WIDTH, height: HEIGHT },
        { image: small, x: 0, y: 0, width: HEIGHT, height: HEIGHT },
        { image: fade(), x: HEIGHT - FADE, y: 0, width: FADE, height: HEIGHT },
        at(words, TEXT_X, top),
        at(name, TEXT_X, top + words.height + 24),
        at(handle, TEXT_X, top + words.height + name.height + 28),
    ];
    const mark = settings.store.watermark.trim().slice(0, 32);
    if (mark) {
        const corner = await text(400, mark, { size: 16, color: 0x808080ff });
        layers.push(at(corner, WIDTH - 24 - Math.min(400, mark.length * 9), HEIGHT - corner.height - 14));
    }
    return encodePng(await canvas(WIDTH, HEIGHT, layers));
}

async function quote(message: Record<string, any>, then: (png: Uint8Array) => unknown) {
    showToast?.(t("Making the picture…"));
    try {
        await then(await draw(message));
    } catch (error) {
        if (!(error instanceof Notice)) log.error("The quote was not made:", error);
        showToast?.(error instanceof Notice ? error.message : t("The picture could not be made."), "danger");
    }
}

definePlugin({
    name: "Quoter",
    description: "Adds the ability to create an inspirational quote image from a message.",
    tags: ["Chat"],
    authors: [Devs.Samwich, Devs.thororen, EquicordDevs.neoarz, Devs.prism],
    settings,

    contextMenus: {
        message(children, { channelId, messageId }) {
            const message = channelId && messageId ? MessageStore.getMessage(channelId, messageId) : undefined;
            if (!message?.author || !plainText(message)) return;
            children.push([{
                id: "quoter",
                label: t("Quote as a picture"),
                icon: "icons/Image.svg",
                children: [
                    { id: "quoter-send", label: t("Send here"), onClick: () => void quote(message, png => sendPicture(channelId!, "quote.png", png, "image/png")) },
                    { id: "quoter-save", label: t("Save picture"), onClick: () => void quote(message, png => saveBytes("quote.png", png)) },
                ],
            }]);
        },
    },
});
