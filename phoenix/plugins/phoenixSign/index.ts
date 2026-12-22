/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import definePlugin from "@utils/types";

definePlugin({
    name: "PhoenixSign",
    description: "Shows a purple Phoenix label in the title bar, so you can tell which Discord is open.",
    authors: [{ name: "ccrccne" }],
    tags: ["Appearance", "Utility"],
    enabledByDefault: true,

    headerBarButton: {
        priority: -100,
        render: () => ({
            tooltip: "Discord Phoenix",
            node: {
                type: "row",
                height: 20,
                paddingX: 8,
                gap: 4,
                radius: 10,
                align: "center",
                background: "#5b2e91",
                children: [
                    { type: "icon", icon: "icons/Fire.svg", size: 12, color: "#ffffff" },
                    { type: "text", text: "Phoenix", size: 12, weight: 600, color: "#ffffff" },
                ],
            },
        }),
    },
});
