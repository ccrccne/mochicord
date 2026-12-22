/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { ApplicationCommandInputType, ApplicationCommandOptionType, findOption, sendBotMessage } from "@api/Commands";
import definePlugin from "@utils/types";
import { CommandArgument, CommandContext } from "@vencord/discord-types";
import { DraftType, UploadAttachmentStore, UploadHandler, UploadManager, UserUtils } from "@webpack/common";
import { applyPalette, GIFEncoder, quantize } from "gifenc";

import { pick, tr } from "../../mochicord/i18n";

const DEFAULT_SIZE = 512;
const MAX_SIZE = 2048;
const PALETTE_SAMPLE = 256;

function loadImage(source: File | string) {
    const isFile = source instanceof File;
    const url = isFile ? URL.createObjectURL(source) : source;

    return new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
            if (isFile) URL.revokeObjectURL(url);
            resolve(img);
        };
        img.onerror = () => reject("No se pudo cargar la imagen. Revisa que el enlace sea una imagen directa.");
        img.crossOrigin = "Anonymous";
        img.src = url;
    });
}

async function resolveImage(opts: CommandArgument[], ctx: CommandContext): Promise<{ src: File | string; name: string; } | null> {
    for (const opt of opts) {
        switch (opt.name) {
            case "imagen": {
                const upload = UploadAttachmentStore.getUpload(ctx.channel.id, opt.name, DraftType.SlashCommand);
                if (!upload) break;
                if (!upload.isImage) throw "El archivo no es una imagen.";
                return { src: upload.item.file, name: upload.item.file.name };
            }
            case "enlace":
                return { src: opt.value, name: opt.value.split("?")[0].split("/").pop() || "imagen" };
            case "usuario": {
                const user = await UserUtils.getUser(opt.value).catch(() => null);
                if (!user) throw "No se pudo obtener a ese usuario.";
                const url = user.getAvatarURL(ctx.guild?.id, 1024).replace(/\.(webp|gif)/, ".png").replace(/\?size=\d+.*$/, "?size=1024");
                return { src: url, name: user.username };
            }
        }
    }
    return null;
}

function toGif(img: HTMLImageElement, maxSide: number) {
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, w, h);
    const { data } = ctx.getImageData(0, 0, w, h);

    // La paleta se calcula sobre una copia pequeña para que sea rápido con imágenes grandes.
    const ps = Math.min(1, PALETTE_SAMPLE / Math.max(w, h));
    const sw = Math.max(1, Math.round(w * ps));
    const sh = Math.max(1, Math.round(h * ps));
    const small = document.createElement("canvas");
    small.width = sw;
    small.height = sh;
    const sctx = small.getContext("2d", { willReadFrequently: true })!;
    sctx.drawImage(canvas, 0, 0, sw, sh);
    const sample = sctx.getImageData(0, 0, sw, sh).data;

    let hasAlpha = false;
    for (let i = 3; i < data.length; i += 4) {
        if (data[i] < 128) { hasAlpha = true; break; }
    }

    const format = hasAlpha ? "rgba4444" : "rgb565";
    const palette = quantize(sample, 256, { format, oneBitAlpha: hasAlpha });
    const index = applyPalette(data, palette, format);
    const transparentIndex = hasAlpha ? palette.findIndex(c => c[3] === 0) : -1;

    const gif = GIFEncoder();
    gif.writeFrame(index, w, h, {
        palette,
        transparent: transparentIndex >= 0,
        transparentIndex: Math.max(0, transparentIndex)
    });
    gif.finish();
    return gif.bytesView();
}

export default definePlugin({
    name: "ImageToGif",
    description: "Añade el comando /imagenagif para convertir cualquier imagen en un GIF",
    authors: [{ name: "cancercocaine", id: 1425095870399123662n }],
    commands: [
        {
            inputType: ApplicationCommandInputType.BUILT_IN,
            name: "imagenagif",
            get description() { return pick("Convierte una imagen en GIF. Usa solo una de las opciones de imagen", "Turns an image into a GIF. Use only one of the image options"); },
            options: [
                {
                    name: "imagen",
                    get description() { return pick("Imagen que quieres convertir", "Image to convert"); },
                    type: ApplicationCommandOptionType.ATTACHMENT
                },
                {
                    name: "enlace",
                    get description() { return pick("Enlace directo a una imagen", "Direct link to an image"); },
                    type: ApplicationCommandOptionType.STRING
                },
                {
                    name: "usuario",
                    get description() { return pick("Usa la foto de perfil de este usuario", "Uses this user's profile picture"); },
                    type: ApplicationCommandOptionType.USER
                },
                {
                    name: "tamaño",
                    get description() { return pick(`Lado más largo en píxeles (por defecto ${DEFAULT_SIZE}, máximo ${MAX_SIZE})`, `Longest side in pixels (${DEFAULT_SIZE} by default, ${MAX_SIZE} at most)`); },
                    type: ApplicationCommandOptionType.INTEGER
                }
            ],
            execute: async (opts, cmdCtx) => {
                const channelId = cmdCtx.channel.id;
                try {
                    const source = await resolveImage(opts, cmdCtx);
                    if (!source) throw "Elige una imagen, un enlace o un usuario.";

                    const size = Math.min(MAX_SIZE, Math.max(16, findOption(opts, "tamaño", DEFAULT_SIZE)));
                    const img = await loadImage(source.src);
                    const bytes = toGif(img, size);

                    const name = source.name.replace(/\.[a-z0-9]+$/i, "") + ".gif";
                    const file = new File([bytes as BlobPart], name, { type: "image/gif" });

                    UploadManager.clearAll(channelId, DraftType.SlashCommand);
                    // Discord limpia el cuadro de texto justo después del comando; esperamos un poco.
                    setTimeout(() => UploadHandler.promptToUpload([file], cmdCtx.channel, DraftType.ChannelMessage), 10);
                } catch (err) {
                    console.error("[ImageToGif]", err);
                    UploadManager.clearAll(channelId, DraftType.SlashCommand);
                    sendBotMessage(channelId, { content: tr(typeof err === "string" ? err : "No se pudo convertir la imagen.") });
                }
            }
        }
    ]
});
