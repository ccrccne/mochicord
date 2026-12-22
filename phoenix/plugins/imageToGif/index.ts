import { ApplicationCommandInputType, ApplicationCommandOptionType, findOption, generateId, sendBotMessage } from "@api/Commands";
import { toGif } from "@api/Files";
import { RestAPI } from "@api/RestAPI";
import { DraftType, UploadAttachmentStore, UploadManager, UserStore } from "@api/Stores";
import { t } from "@utils/i18n";
import { log } from "@utils/Logger";
import { showToast } from "@utils/native";
import { avatarUrl } from "@utils/people";
import definePlugin from "@utils/types";

const DEFAULT_SIZE = 512;
const MAX_SIZE = 2048;

/** Something to tell the person, not a failure of the plugin. */
class Notice extends Error { }

/** Discord turns its WebP pictures into PNG when asked. */
function readable(link: string): string {
    if (!URL.canParse(link)) throw new Notice(t("That is not a link."));
    const url = new URL(link);
    if (url.protocol !== "https:") throw new Notice(t("The link has to start with https://"));
    if (url.hostname === "cdn.discordapp.com" && /^\/(ephemeral-)?attachments\//.test(url.pathname)) url.hostname = "media.discordapp.net";
    if (url.hostname === "media.discordapp.net" || /^images-ext-\d+\.discordapp\.net$/.test(url.hostname)) url.searchParams.set("format", "png");
    else if (url.hostname === "cdn.discordapp.com") url.pathname = url.pathname.replace(/\.webp$/, ".png");
    return url.href;
}

async function download(link: string): Promise<Uint8Array> {
    const response = await fetch(readable(link)).catch(() => undefined);
    if (!response?.ok) throw new Notice(t("The picture could not be downloaded. Check that the link goes straight to it."));
    return response.bytes();
}

async function picture(args: Equicord.CommandArgument[], channelId: string): Promise<{ bytes: Uint8Array; name: string; } | undefined> {
    const upload = UploadAttachmentStore.getUpload(channelId, "imagen", DraftType.SlashCommand);
    if (upload) return { bytes: await upload.item.file.bytes(), name: upload.filename };

    const link = findOption<string>(args, "enlace")?.trim();
    if (link) return { bytes: await download(link), name: link.split(/[?#]/)[0].split("/").pop() || "imagen" };

    const userId = findOption<string>(args, "usuario");
    if (!userId) return undefined;
    const user = UserStore.getUser(userId) ?? await RestAPI.get(`/users/${userId}`).then(({ body }) => body, () => undefined);
    if (!user) throw new Notice(t("That person could not be found."));
    return { bytes: await download(avatarUrl(user as { id: string; avatar?: string; }, 1024)), name: user.username };
}

async function send(channelId: string, filename: string, bytes: Uint8Array) {
    const { body } = await RestAPI.post<{ attachments: { upload_url: string; upload_filename: string; }[]; }>({
        url: `/channels/${channelId}/attachments`,
        body: { files: [{ id: "0", filename, file_size: bytes.length, is_clip: false }] },
    });
    const [target] = body.attachments;
    const uploaded = await fetch(target.upload_url, { method: "PUT", headers: { "Content-Type": "image/gif" }, body: bytes });
    if (!uploaded.ok) throw new Error(`The upload answered ${uploaded.status}`);
    await RestAPI.post({
        url: `/channels/${channelId}/messages`,
        body: { content: "", nonce: generateId(), attachments: [{ id: "0", filename, uploaded_filename: target.upload_filename }] },
    });
}

definePlugin({
    name: "ImageToGif",
    description: "Adds the /imagenagif command, which turns any picture into a GIF and sends it.",
    authors: [{ name: "ccrccne" }],
    tags: ["Commands", "Fun"],

    commands: [{
        name: "imagenagif",
        description: "Turns a picture into a GIF. Use only one of the picture options",
        inputType: ApplicationCommandInputType.BUILT_IN,
        options: [
            { name: "imagen", description: "Picture to turn into a GIF", type: ApplicationCommandOptionType.ATTACHMENT },
            { name: "enlace", description: "Direct link to a picture", type: ApplicationCommandOptionType.STRING },
            { name: "usuario", description: "Use this person's profile picture", type: ApplicationCommandOptionType.USER },
            { name: "tamaño", description: "Longest side in pixels (512 by default, 2048 at most)", type: ApplicationCommandOptionType.INTEGER },
        ],
        async execute(args, { channel }) {
            try {
                const source = await picture(args, channel.id);
                if (!source) throw new Notice(t("Choose a picture, a link or a person."));
                showToast?.(t("Making the GIF…"));
                const size = Math.min(MAX_SIZE, Math.max(16, Number(findOption(args, "tamaño", DEFAULT_SIZE)) || DEFAULT_SIZE));
                const gif = await toGif(source.bytes, size).catch(error => {
                    log.warn("The picture could not be read:", error);
                    throw new Notice(t("That file could not be turned into a GIF. PNG, JPG, BMP and GIF pictures work."));
                });
                await send(channel.id, `${source.name.replace(/\.[a-z0-9]+$/i, "")}.gif`, gif);
            } catch (error) {
                if (!(error instanceof Notice)) log.error("The GIF was not sent:", error);
                sendBotMessage(channel.id, { content: error instanceof Notice ? error.message : t("The GIF could not be sent here.") });
            } finally {
                UploadManager.clearAll(channel.id, DraftType.SlashCommand);
            }
        },
    }],
});
