/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Plugin } from "@utils/types";

const AUTHOR = 1425095870399123662n;

export const isMochicordPlugin = (plugin: Plugin) => plugin.authors.some(author => author.id === AUTHOR);
