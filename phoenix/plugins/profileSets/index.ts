/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";
import { RestAPI } from "@api/RestAPI";
import { UserStore } from "@api/Stores";
import { EquicordDevs } from "@utils/constants";
import { t } from "@utils/i18n";
import { openModal } from "@utils/modal";
import { showToast } from "@utils/native";
import { formatDate } from "@utils/places";
import definePlugin from "@utils/types";

interface Look {
    globalName: string | null;
    bio: string;
    pronouns: string;
    accentColor: number | null;
    themeColors: number[] | null;
    /** The hash Discord gives each picture, to change only the ones that differ. */
    avatar: string | null;
    banner: string | null;
}

interface Preset extends Look {
    name: string;
    timestamp: number;
    avatarDataUrl: string | null;
    bannerDataUrl: string | null;
}

let presets: Preset[] = [];
let name = "";
let busy = false;
let modal: Equicord.CustomModalHandle | undefined;

const me = () => UserStore.getCurrentUser()?.id as string | undefined;
const key = () => `ProfilePresets_v3:${me()}`;

async function current(): Promise<Look> {
    const { body } = await RestAPI.get<Record<string, any>>({ url: `/users/${me()}/profile`, query: { with_mutual_guilds: false } });
    const { user, user_profile: profile } = body;
    return {
        globalName: user.global_name ?? null,
        bio: profile?.bio ?? user.bio ?? "",
        pronouns: profile?.pronouns ?? "",
        accentColor: profile?.accent_color ?? user.accent_color ?? null,
        themeColors: profile?.theme_colors ?? null,
        avatar: user.avatar ?? null,
        banner: profile?.banner ?? user.banner ?? null,
    };
}

async function picture(kind: "avatars" | "banners", hash: string | null): Promise<string | null> {
    if (!hash) return null;
    const type = hash.startsWith("a_") ? "gif" : "png";
    const response = await fetch(`https://cdn.discordapp.com/${kind}/${me()}/${hash}.${type}?size=1024`);
    if (!response.ok) throw new Error(`The picture answered ${response.status}`);
    const bytes = await response.bytes();
    let text = "";
    for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return `data:image/${type};base64,${btoa(text)}`;
}

async function save() {
    const look = await current();
    const [avatarDataUrl, bannerDataUrl] = await Promise.all([picture("avatars", look.avatar), picture("banners", look.banner)]);
    const title = name.trim() || t("Profile {}", presets.length + 1);
    presets = [...presets.filter(preset => preset.name !== title), { ...look, name: title, timestamp: Date.now(), avatarDataUrl, bannerDataUrl }];
    name = "";
    await DataStore.set(key(), presets);
    showToast?.(t("Saved “{}”", title), "success");
}

async function apply(preset: Preset) {
    const now = await current();
    const differs = (field: keyof Look) => JSON.stringify(now[field]) !== JSON.stringify(preset[field]);
    const user: Record<string, string | null> = {};
    if (differs("globalName")) user.global_name = preset.globalName;
    if (differs("avatar")) user.avatar = preset.avatarDataUrl;
    if (differs("banner")) user.banner = preset.bannerDataUrl;
    const profile: Record<string, string | number | number[] | null> = {};
    if (differs("bio")) profile.bio = preset.bio;
    if (differs("pronouns")) profile.pronouns = preset.pronouns;
    if (differs("accentColor")) profile.accent_color = preset.accentColor;
    if (differs("themeColors")) profile.theme_colors = preset.themeColors;
    if (Object.keys(user).length) await RestAPI.patch({ url: "/users/@me", body: user });
    if (Object.keys(profile).length) await RestAPI.patch({ url: "/users/@me/profile", body: profile });
    showToast?.(t("Now using “{}”", preset.name), "success");
}

function body(): Equicord.UiNode {
    return {
        type: "stack", gap: 12,
        children: [
            { type: "text", text: t("Save your picture, banner, name, pronouns, colors and description as they are now, and go back to them whenever you want."), size: 12, color: "muted" },
            {
                type: "row", gap: 8, align: "center",
                children: [
                    { type: "input", id: "name", value: name, placeholder: t("Name for this profile"), action: "name" },
                    { type: "button", id: "save", label: busy ? t("Wait…") : t("Save current"), variant: "primary", size: "small", action: "save" },
                ],
            },
            {
                type: "scroll", id: "presets", maxHeight: 320, gap: 2,
                children: presets.map((preset, index): Equicord.UiNode => ({
                    type: "row", gap: 10, align: "center", padding: 8, radius: 8, hover: true,
                    children: [
                        {
                            type: "stack", gap: 2, flexGrow: 1,
                            children: [
                                { type: "text", text: preset.name, weight: 600 },
                                { type: "text", text: [preset.globalName, formatDate(preset.timestamp)].filter(Boolean).join(" · "), size: 12, color: "muted" },
                            ],
                        },
                        { type: "button", id: `use-${index}`, label: t("Use"), variant: "secondary", size: "small", action: `use:${index}` },
                        { type: "button", id: `delete-${index}`, label: t("Delete"), variant: "danger_secondary", size: "small", action: `delete:${index}` },
                    ],
                })),
            },
        ],
    };
}

const draw = () => void modal?.update({ body: body() });

async function run(work: () => Promise<void>) {
    if (busy) return;
    busy = true;
    draw();
    try {
        await work();
    } catch {
        showToast?.(t("Discord did not save the change. Try again in a moment."), "danger");
    }
    busy = false;
    draw();
}

async function openPresets() {
    modal?.close();
    const saved = await DataStore.get<Preset[]>(key());
    presets = Array.isArray(saved) ? saved : [];
    const opened = openModal({
        title: t("Saved profiles"),
        size: "md",
        body: body(),
        footer: [{ id: "close", label: "Close", variant: "secondary", action: "__eq_close__" }],
        onAction(action, value = "") {
            if (action === "name") {
                name = value;
                return;
            }
            if (action === "save") return void run(save);
            const [verb, index] = action.split(":");
            const preset = presets[Number(index)];
            if (!preset) return;
            if (verb === "use") void run(() => apply(preset));
            if (verb === "delete") void run(async () => {
                presets = presets.filter(entry => entry !== preset);
                await DataStore.set(key(), presets);
            });
        },
        onClose() {
            if (modal === opened) modal = undefined;
        },
    });
    modal = opened;
}

definePlugin({
    name: "ProfileSets",
    description: "Saves how your profile looks and brings it back with a click, from your account menu.",
    tags: ["Appearance", "Customisation", "Utility"],
    authors: [EquicordDevs.omaw, EquicordDevs.justjxke],

    toolboxActions: { "Saved profiles": () => void openPresets() },

    contextMenus: {
        "account"(children) {
            children.push([{ id: "profile-sets", label: t("Saved profiles"), onClick: () => void openPresets() }]);
        },
    },

    stop() {
        modal?.close();
        modal = undefined;
        presets = [];
    },
});
