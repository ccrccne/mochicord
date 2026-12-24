/*
 * Mochicord, a client mod for Discord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import definePlugin from "@utils/types";

// The loader does the work, in api/accounts.rs.
definePlugin({
    name: "HideOtherAccounts",
    description: "Shows your other accounts as offline while you are using a different one.",
    authors: [{ name: "ccrccne" }],
    tags: ["Privacy", "Utility"],
});
