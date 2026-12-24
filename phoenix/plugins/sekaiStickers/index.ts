/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { addChatBarButton } from "@api/ChatButtons";
import { definePluginSettings } from "@api/Settings";
import { SelectedChannelStore } from "@api/Stores";
import { Devs } from "@utils/constants";
import { t } from "@utils/i18n";
import { openModal } from "@utils/modal";
import { showToast } from "@utils/native";
import { sendPicture } from "@utils/pictures";
import definePlugin, { OptionType } from "@utils/types";

import { characters } from "./characters";

const settings = definePluginSettings({
    AutoCloseModal: {
        type: OptionType.BOOLEAN,
        description: "Auto close modal when done",
        default: true,
    },
});

const WIDTH = 296;
const HEIGHT = 256;
const OUTLINE = 3;
const MAX_SHOWN = 30;
const SIZES = [16, 20, 24, 28, 32, 36, 40, 46, 52, 60];
const link = (picture: string) => `https://st.ayaka.one/img/${picture}`;

let removeButton: (() => void) | undefined;
let modal: Equicord.CustomModalHandle | undefined;

interface Draft {
    index: number;
    text: string;
    size: number;
    y: number;
    query: string;
    picking: boolean;
    sending: boolean;
}

async function draw({ index, text, size, y }: Draft): Promise<Uint8Array> {
    const [, picture, color] = characters[index];
    const answer = await fetch(link(picture));
    if (!answer.ok) throw new Error(`The picture answered ${answer.status}`);
    const [image] = await equicord.images.decode(await answer.bytes());
    const ratio = Math.min(WIDTH / image.width, HEIGHT / image.height);
    const width = Math.round(image.width * ratio);
    const height = Math.round(image.height * ratio);
    const layers = [{ image, x: Math.round((WIDTH - width) / 2), y: Math.round((HEIGHT - height) / 2), width, height }];
    if (text.trim()) {
        const write = (rgb: string) => equicord.images.text(WIDTH, text, { size, color: Number(`0x${rgb}FF`), background: 0 });
        const [white, colored] = [await write("FFFFFF"), await write(color.slice(1))];
        // The place is that of the first line's base, and the text starts above it.
        const top = Math.max(0, Math.min(y - size, HEIGHT - colored.height));
        const put = (layer: Equicord.ImageFrame, dx: number, dy: number) =>
            layers.push({ image: layer, x: dx, y: top + dy, width: layer.width, height: layer.height });
        for (const dx of [-OUTLINE, 0, OUTLINE]) {
            for (const dy of [-OUTLINE, 0, OUTLINE]) if (dx || dy) put(white, dx, dy);
        }
        put(colored, 0, 0);
    }
    return equicord.images.encodePng(await equicord.images.canvas(WIDTH, HEIGHT, layers));
}

function picker({ query }: Draft): Equicord.UiNode {
    const wanted = query.trim().toLowerCase();
    const found = characters.flatMap(([name, picture], index) => name.toLowerCase().includes(wanted) ? [{ name, picture, index }] : []);
    return {
        type: "stack", gap: 12,
        children: [
            { type: "input", id: "query", value: query, placeholder: t("Search a character"), action: "query" },
            {
                type: "scroll", id: "characters", maxHeight: 420,
                children: [{
                    type: "row", gap: 10, wrap: true,
                    children: found.slice(0, MAX_SHOWN).map(({ name, picture, index }): Equicord.UiNode => ({
                        type: "stack", gap: 4, padding: 6, radius: 8, hover: true, align: "center", action: `pick:${index}`,
                        children: [{ type: "image", src: link(picture), width: 110, height: 95 }, { type: "text", text: name, size: 12 }],
                    })),
                }],
            },
        ],
    };
}

function editor({ index, text, size, y }: Draft): Equicord.UiNode {
    const [name, picture] = characters[index];
    return {
        type: "row", gap: 20, align: "start",
        children: [
            {
                type: "stack", gap: 8, align: "center",
                children: [
                    { type: "image", src: link(picture), width: WIDTH, height: HEIGHT },
                    { type: "button", id: "change", label: name, tooltip: t("Pick another character"), variant: "secondary", size: "small", action: "change" },
                ],
            },
            {
                type: "stack", gap: 10, flexGrow: 1,
                children: [
                    { type: "text", text: t("Text"), weight: 600 },
                    { type: "input", id: "text", value: text, multiline: true, action: "text" },
                    { type: "text", text: t("Size"), weight: 600 },
                    { type: "slider", id: "size", value: size, markers: SIZES, stickToMarkers: false, action: "size" },
                    { type: "text", text: t("Height of the text"), weight: 600 },
                    { type: "slider", id: "height", value: y, markers: [0, 64, 128, 192, HEIGHT], stickToMarkers: false, action: "height" },
                ],
            },
        ],
    };
}

function pick(index: number): Draft {
    const [, , , text, , y, size] = characters[index];
    return { index, text, size, y, query: "", picking: false, sending: false };
}

function openEditor() {
    if (modal) return modal.close();
    let draft = pick(Math.max(0, characters.findIndex(([name]) => name === "Emu 13")));
    const view = () => ({
        body: draft.picking ? picker(draft) : editor(draft),
        footer: draft.picking ? [] : [{ label: draft.sending ? t("Sending…") : t("Send"), action: "send", variant: "primary" as const, disabled: draft.sending }],
    });
    const redraw = () => opened.update(view());
    const send = async () => {
        const channelId = SelectedChannelStore.getChannelId();
        if (!channelId || draft.sending) return;
        const sent = draft;
        sent.sending = true;
        redraw();
        try {
            await sendPicture(channelId, "sekai-sticker.png", await draw(sent), "image/png");
            if (settings.store.AutoCloseModal) opened.close();
        } catch (error) {
            console.warn("SekaiStickers", error);
            showToast?.(t("The sticker could not be sent."), "danger");
        }
        sent.sending = false;
        redraw();
    };
    const opened = openModal({
        title: "Sekai Stickers",
        size: "lg",
        ...view(),
        onAction(action, value = "") {
            const [name, detail] = action.split(":");
            if (name === "send") return void send();
            if (name === "text") return void (draft.text = value);
            if (name === "size") draft.size = Math.max(8, Math.min(Number(value) || draft.size, 100));
            else if (name === "height") draft.y = Math.max(0, Math.min(Number(value) || 0, HEIGHT));
            else if (name === "change") draft.picking = true;
            else if (name === "query") draft.query = value;
            else if (name === "pick") draft = pick(Number(detail));
            redraw();
        },
        onClose() {
            if (modal === opened) modal = undefined;
        },
    });
    modal = opened;
}

definePlugin({
    name: "SekaiStickers",
    description: "Write on Project Sekai characters and send them as pictures, from the button in the chat box.",
    tags: ["Chat", "Emotes"],
    authors: [Devs.MaiKokain],
    isModified: true,
    settings,

    start() {
        removeButton = addChatBarButton("sekai-stickers", { icon: "icons/Sticker.svg", tooltip: "Sekai Stickers", onClick: openEditor });
    },

    stop() {
        removeButton?.();
        removeButton = undefined;
        modal?.close();
        modal = undefined;
    },
});
