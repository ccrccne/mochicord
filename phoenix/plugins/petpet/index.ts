import { ApplicationCommandInputType, ApplicationCommandOptionType, findOption, sendBotMessage } from "@api/Commands";
import { canvas, decode, encodeGif } from "@api/Images";
import { migratePluginSettings } from "@api/Settings";
import { DraftType, UploadManager } from "@api/Stores";
import { Devs } from "@utils/constants";
import { t } from "@utils/i18n";
import { log } from "@utils/Logger";
import { showToast } from "@utils/native";
import { download, Notice, picture, sendGif } from "@utils/pictures";
import definePlugin from "@utils/types";

const FRAMES = 10;
const DEFAULT_DELAY = 20;
const DEFAULT_RESOLUTION = 128;
const MAX_RESOLUTION = 512;

let hands: Promise<Equicord.ImageFrame[]> | undefined;

function getHands() {
    hands ??= Promise.all(Array.from({ length: FRAMES }, async (_, i) =>
        (await decode(await download(`https://raw.githubusercontent.com/VenPlugs/petpet/main/frames/pet${i}.gif`)))[0]));
    hands.catch(() => hands = undefined);
    return hands;
}

function drawFrame(image: Equicord.ImageFrame, hand: Equicord.ImageFrame, i: number, size: number) {
    const squish = i < FRAMES / 2 ? i : FRAMES - i;
    const width = 0.8 + squish * 0.02;
    const height = 0.8 - squish * 0.05;
    const at = (value: number) => Math.round(value * size);
    return canvas(size, size, [
        { image, x: at((1 - width) * 0.5 + 0.1), y: at(1 - height - 0.08), width: at(width), height: at(height) },
        { image: hand, x: 0, y: 0, width: size, height: size },
    ]);
}

migratePluginSettings("PetPet", "petpet");

definePlugin({
    name: "PetPet",
    description: "Adds a /petpet slash command to create headpet gifs from any image",
    tags: ["Fun", "Commands"],
    authors: [Devs.Ven, Devs.u32],
    isVencord: true,

    commands: [{
        name: "petpet",
        description: "Create a petpet gif. You can only specify one of the image options",
        inputType: ApplicationCommandInputType.BUILT_IN,
        options: [
            { name: "delay", description: "The delay between each frame in ms. 20 by default and at least", type: ApplicationCommandOptionType.INTEGER },
            { name: "resolution", description: "Resolution for the gif. 128 by default, 512 at most", type: ApplicationCommandOptionType.INTEGER },
            { name: "image", description: "Image attachment to use", type: ApplicationCommandOptionType.ATTACHMENT },
            { name: "url", description: "URL to fetch image from", type: ApplicationCommandOptionType.STRING },
            { name: "user", description: "User whose avatar to use as image", type: ApplicationCommandOptionType.USER },
        ],
        async execute(args, { channel }) {
            try {
                const delay = Number(findOption(args, "delay", DEFAULT_DELAY));
                if (!(delay >= DEFAULT_DELAY)) throw new Notice(t("Delay must be at least 20."));
                const source = await picture(args, channel.id, { file: "image", link: "url", user: "user" });
                if (!source) throw new Notice(t("Choose a picture, a link or a person."));
                showToast?.(t("Making the GIF…"));
                const [image] = await decode(source.bytes).catch(() => {
                    throw new Notice(t("That file could not be turned into a GIF. PNG, JPG, BMP and GIF pictures work."));
                });
                const size = Math.min(MAX_RESOLUTION, Math.max(16, Math.round(Number(findOption(args, "resolution", DEFAULT_RESOLUTION))) || DEFAULT_RESOLUTION));
                const frames = await Promise.all((await getHands()).map((hand, i) => drawFrame(image, hand, i, size)));
                await sendGif(channel.id, "petpet.gif", await encodeGif(frames.map(frame => ({ ...frame, delay }))));
            } catch (error) {
                if (!(error instanceof Notice)) log.error("The petpet was not sent:", error);
                sendBotMessage(channel.id, { content: error instanceof Notice ? error.message : t("The GIF could not be sent here.") });
            } finally {
                UploadManager.clearAll(channel.id, DraftType.SlashCommand);
            }
        },
    }],
});
