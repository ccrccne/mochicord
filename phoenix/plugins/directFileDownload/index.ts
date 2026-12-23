/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { MessageStore } from "@api/Stores";
import { Devs } from "@utils/constants";
import { t } from "@utils/i18n";
import { downloadToDownloads, showToast } from "@utils/native";
import definePlugin from "@utils/types";

interface Attachment {
    id: string;
    url: string;
    filename: string;
}

function save(files: Attachment[]) {
    const saved = files.filter(({ url, filename }) => downloadToDownloads?.(url, filename)).length;
    if (saved < files.length) showToast?.(t("The file could not be downloaded."), "danger");
    else showToast?.(saved > 1 ? t("Saving {} files to Downloads", saved) : t("Saving {} to Downloads", files[0].filename), "success");
}

definePlugin({
    name: "DirectFileDownload",
    description: "Directly download files from Discord instead of opening them in the browser",
    tags: ["Utility", "Media"],
    authors: [Devs.imnotplayinginreallife],
    isVencord: true,

    contextMenus: {
        "message"(children, { messageId, channelId, attachmentId }) {
            if (!messageId || !channelId) return;
            const files: Attachment[] = MessageStore.getMessage(channelId, messageId)?.attachments ?? [];
            const picked = files.filter(file => file.id === attachmentId);
            const wanted = picked.length ? picked : files;
            if (!wanted.length) return;
            children.push([{
                id: "direct-file-download",
                label: wanted.length > 1 ? t("Download {} files", wanted.length) : t("Download file"),
                onClick: () => save(wanted),
            }]);
        },
    },
});
