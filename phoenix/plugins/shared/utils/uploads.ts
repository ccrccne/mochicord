/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { generateId } from "@api/Commands";
import { RestAPI } from "@api/RestAPI";

/** Uploads a file and sends it alone, with what Discord needs to know about it. */
export async function sendFile(
    channelId: string,
    { name, bytes }: { name: string; bytes: Uint8Array; },
    type: string,
    attachment: Record<string, unknown> = {},
    message: Record<string, unknown> = {},
) {
    const { body } = await RestAPI.post<{ attachments: { upload_url: string; upload_filename: string; }[]; }>({
        url: `/channels/${channelId}/attachments`,
        body: { files: [{ id: "0", filename: name, file_size: bytes.length, ...attachment }] },
    });
    const [target] = body.attachments;
    const uploaded = await fetch(target.upload_url, { method: "PUT", headers: { "Content-Type": type }, body: bytes });
    if (!uploaded.ok) throw new Error(`The upload answered ${uploaded.status}`);
    await RestAPI.post({
        url: `/channels/${channelId}/messages`,
        body: { content: "", nonce: generateId(), ...message, attachments: [{ id: "0", filename: name, uploaded_filename: target.upload_filename, ...attachment }] },
    });
}
