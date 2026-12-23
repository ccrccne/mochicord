/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { findOption, generateId } from "@api/Commands";
import { RestAPI } from "@api/RestAPI";
import { DraftType, UploadAttachmentStore, UserStore } from "@api/Stores";
import { t } from "./i18n";
import { avatarUrl } from "./people";

/** Something to tell the person, not a failure of the plugin. */
export class Notice extends Error { }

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

export async function download(link: string): Promise<Uint8Array> {
    const response = await fetch(readable(link)).catch(() => undefined);
    if (!response?.ok) throw new Notice(t("The picture could not be downloaded. Check that the link goes straight to it."));
    return response.bytes();
}

/** The picture picked in a command: a file, a link or someone's avatar. */
export async function picture(args: Equicord.CommandArgument[], channelId: string, names: { file: string; link: string; user: string; }): Promise<{ bytes: Uint8Array; name: string; } | undefined> {
    const upload = UploadAttachmentStore.getUpload(channelId, names.file, DraftType.SlashCommand);
    if (upload) return { bytes: await upload.item.file.bytes(), name: upload.filename };

    const link = findOption<string>(args, names.link)?.trim();
    if (link) return { bytes: await download(link), name: link.split(/[?#]/)[0].split("/").pop() || "image" };

    const userId = findOption<string>(args, names.user);
    if (!userId) return undefined;
    const user = UserStore.getUser(userId) ?? await RestAPI.get(`/users/${userId}`).then(({ body }) => body, () => undefined);
    if (!user) throw new Notice(t("That person could not be found."));
    return { bytes: await download(avatarUrl(user as { id: string; avatar?: string; }, 1024)), name: user.username };
}

/** Sends a picture to a channel. */
export async function sendPicture(channelId: string, filename: string, bytes: Uint8Array, type: string) {
    const { body } = await RestAPI.post<{ attachments: { upload_url: string; upload_filename: string; }[]; }>({
        url: `/channels/${channelId}/attachments`,
        body: { files: [{ id: "0", filename, file_size: bytes.length, is_clip: false }] },
    });
    const [target] = body.attachments;
    const uploaded = await fetch(target.upload_url, { method: "PUT", headers: { "Content-Type": type }, body: bytes });
    if (!uploaded.ok) throw new Error(`The upload answered ${uploaded.status}`);
    await RestAPI.post({
        url: `/channels/${channelId}/messages`,
        body: { content: "", nonce: generateId(), attachments: [{ id: "0", filename, uploaded_filename: target.upload_filename }] },
    });
}

export const sendGif = (channelId: string, filename: string, bytes: Uint8Array) => sendPicture(channelId, filename, bytes, "image/gif");
