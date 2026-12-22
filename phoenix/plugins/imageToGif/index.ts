/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { ApplicationCommandInputType, ApplicationCommandOptionType, findOption, sendBotMessage } from "@api/Commands";
import { toGif } from "@api/Files";
import { DraftType, UploadManager } from "@api/Stores";
import { t } from "@utils/i18n";
import { log } from "@utils/Logger";
import { showToast } from "@utils/native";
import { Notice, picture, sendGif } from "@utils/pictures";
import definePlugin from "@utils/types";

const DEFAULT_SIZE = 512;
const MAX_SIZE = 2048;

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
                const source = await picture(args, channel.id, { file: "imagen", link: "enlace", user: "usuario" });
                if (!source) throw new Notice(t("Choose a picture, a link or a person."));
                showToast?.(t("Making the GIF…"));
                const size = Math.min(MAX_SIZE, Math.max(16, Number(findOption(args, "tamaño", DEFAULT_SIZE)) || DEFAULT_SIZE));
                const gif = await toGif(source.bytes, size).catch(error => {
                    log.warn("The picture could not be read:", error);
                    throw new Notice(t("That file could not be turned into a GIF. PNG, JPG, BMP and GIF pictures work."));
                });
                await sendGif(channel.id, `${source.name.replace(/\.[a-z0-9]+$/i, "")}.gif`, gif);
            } catch (error) {
                if (!(error instanceof Notice)) log.error("The GIF was not sent:", error);
                sendBotMessage(channel.id, { content: error instanceof Notice ? error.message : t("The GIF could not be sent here.") });
            } finally {
                UploadManager.clearAll(channel.id, DraftType.SlashCommand);
            }
        },
    }],
});
