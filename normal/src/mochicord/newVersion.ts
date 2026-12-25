/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { showNotification } from "@api/Notifications";
import { Logger } from "@utils/Logger";

import { pick } from "./i18n";

const EVERY = 6 * 60 * 60 * 1000;
const RETRY = 10 * 60 * 1000;

const numbers = (version: string) => /^v?\d+(\.\d+)*$/.test(version) ? version.replace("v", "").split(".").map(Number) : null;

/** The version in `tag`, when it is newer than `current`. */
export function newer(tag: string, current: string): string | null {
    const [there, here] = [numbers(tag), numbers(current)];
    if (!there || !here) return null;
    for (let i = 0; i < Math.max(there.length, here.length); i++) {
        const difference = (there[i] ?? 0) - (here[i] ?? 0);
        if (difference) return difference > 0 ? tag.replace("v", "") : null;
    }
    return null;
}

async function install() {
    showNotification({
        title: "Mochicord",
        body: pick("Descargando la versión nueva. Discord se cierra y se abre solo.", "Downloading the new version. Discord closes and opens again on its own."),
    });
    if (await VencordNative.native.installUpdate()) return;
    showNotification({
        title: pick("No se pudo actualizar Mochicord", "Mochicord could not be updated"),
        body: pick("Revisa tu internet y haz clic aquí para intentarlo de nuevo.", "Check your internet and click here to try again."),
        permanent: true,
        onClick: install,
    });
}

let told = "";

async function look() {
    const response = await fetch("https://api.github.com/repos/ccrccne/mochicord/releases/latest", { cache: "no-store" });
    if (!response.ok) throw new Error(`GitHub returned status ${response.status}`);
    const version = newer((await response.json()).tag_name ?? "", MOCHICORD_VERSION);
    if (!version || version === told) return;
    told = version;
    showNotification({
        title: pick(`Mochicord ${version} está disponible`, `Mochicord ${version} is available`),
        body: pick("Haz clic aquí para actualizar. Discord se cierra y se abre solo.", "Click here to update. Discord closes and opens again on its own."),
        permanent: true,
        onClick: install,
    });
}

/** Tells the person about each new version once, also when Discord stays open for days. */
export async function announceNewVersions() {
    let wait = EVERY;
    try {
        await look();
    } catch (error) {
        new Logger("Mochicord").warn("Could not look for a new version", error);
        wait = RETRY;
    }
    setTimeout(announceNewVersions, wait);
}
