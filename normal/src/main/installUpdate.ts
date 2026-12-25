/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { spawn } from "child_process";
import { dirname, join } from "path";

let running: Promise<boolean> | undefined;

/**
 * The Mochicord app downloads the new version, checks it, puts it in place and opens Discord again.
 * It closes Discord once everything is downloaded, so an answer only arrives when the update failed.
 */
export function installUpdate(): Promise<boolean> {
    return running ??= new Promise<boolean>(resolve => {
        const app = join(process.env.LOCALAPPDATA ?? "", "Mochicord", "Mochicord.exe");
        spawn(app, ["--silencio", "--actualizar", "--normal"], { cwd: dirname(app), detached: true, stdio: "ignore" })
            .on("error", () => resolve(false))
            .on("exit", code => resolve(code === 0));
    }).finally(() => running = undefined);
}
