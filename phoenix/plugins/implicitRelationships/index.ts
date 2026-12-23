/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { RestAPI } from "@api/RestAPI";
import { definePluginSettings } from "@api/Settings";
import { RelationshipStore, UserStore } from "@api/Stores";
import { Devs } from "@utils/constants";
import { t } from "@utils/i18n";
import { openModal } from "@utils/modal";
import { openProfile } from "@utils/native";
import { openDm } from "@utils/people";
import { plain, userNames } from "@utils/places";
import definePlugin, { OptionType } from "@utils/types";

interface Affinity {
    id: string;
    rank: number;
}

const MAX_RESULTS = 60;

const settings = definePluginSettings({
    sortByAffinity: {
        type: OptionType.BOOLEAN,
        default: true,
        description: "Whether to sort implicit relationships by their affinity to you.",
        onChange: () => draw(),
    },
});

let people: Affinity[] | undefined;
let failed = false;
let query = "";
let modal: Equicord.CustomModalHandle | undefined;
/** People Phoenix does not know, asked for one at a time. */
const learned = new Map<string, Record<string, any> | null>();

const namesOf = (id: string) => {
    const user = learned.get(id);
    return [...new Set([...userNames(id), user?.global_name, user?.username].filter(Boolean) as string[])];
};

function shown() {
    const wanted = plain(query.trim().replace(/^@/, ""));
    const list = (people ?? [])
        .filter(({ id }) => !RelationshipStore.getRelationship(id) && learned.get(id) !== null)
        .map(person => ({ ...person, names: namesOf(person.id) }))
        .filter(({ id, names }) => !wanted || id === wanted || names.some(name => plain(name).includes(wanted)));
    return settings.store.sortByAffinity
        ? list.sort((a, b) => a.rank - b.rank)
        : list.sort((a, b) => (a.names[0] ?? a.id).localeCompare(b.names[0] ?? b.id));
}

function body(): Equicord.UiNode {
    const list = shown();
    const status = failed ? t("Discord did not answer. Try again in a moment.") : people ? t("{} people you talk to who are not your friends", list.length) : t("Loading…");
    return {
        type: "stack", gap: 12,
        children: [
            { type: "input", id: "query", value: query, placeholder: t("Name or ID…"), action: "query" },
            { type: "text", text: status, size: 12, color: "muted" },
            {
                type: "scroll", id: "implicit", height: 380, gap: 2,
                children: list.slice(0, MAX_RESULTS).map(({ id, names }): Equicord.UiNode => ({
                    type: "row", gap: 12, align: "center", padding: 8, radius: 8, hover: true,
                    children: [
                        { type: "avatar", userId: id, name: names[0] ?? id, size: 32 },
                        { type: "text", text: names[0] ?? id, weight: 600, flexGrow: 1 },
                        ...openProfile ? [{ type: "button" as const, id: `profile-${id}`, label: "View Profile", variant: "secondary" as const, size: "small" as const, action: `profile:${id}` }] : [],
                        { type: "button", id: `dm-${id}`, label: t("Message"), variant: "secondary", size: "small", action: `dm:${id}` },
                    ],
                })),
            },
        ],
    };
}

const draw = () => void modal?.update({ body: body() });

async function learnNames(opened: Equicord.CustomModalHandle) {
    for (const { id } of shown().slice(0, MAX_RESULTS)) {
        if (modal !== opened) return;
        if (learned.has(id) || UserStore.getUser(id)) continue;
        await RestAPI.get<Record<string, any>>({ url: `/users/${id}` }).then(
            ({ body }) => learned.set(id, body),
            error => {
                if (error?.status === 404) learned.set(id, null);
            },
        );
        draw();
    }
}

async function load(opened: Equicord.CustomModalHandle) {
    try {
        const { body } = await RestAPI.get<{ user_affinities?: Record<string, any>[]; }>({ url: "/users/@me/affinities/v2/users" });
        people = (body?.user_affinities ?? [])
            .map((entry, index) => ({ id: String(entry.other_user_id ?? entry.user_id ?? ""), rank: Number(entry.communication_rank) || 1000 + index }))
            .filter(({ id }) => id !== "");
        failed = false;
    } catch {
        failed = true;
    }
    draw();
    if (!failed) await learnNames(opened);
}

function openImplicit() {
    modal?.close();
    query = "";
    const opened = openModal({
        title: t("Implicit relationships"),
        size: "md",
        body: body(),
        footer: [{ id: "close", label: "Close", variant: "secondary", action: "__eq_close__" }],
        onAction(action, value = "") {
            if (action === "query") {
                query = value;
                return draw();
            }
            const [name, id] = action.split(":");
            if (name !== "profile" && name !== "dm") return;
            opened.close();
            if (name === "profile") openProfile?.(id);
            else void openDm(id);
        },
        onClose() {
            if (modal === opened) modal = undefined;
        },
    });
    modal = opened;
    void load(opened);
}

definePlugin({
    name: "ImplicitRelationships",
    description: "Shows your implicit relationships in the Friends tab.",
    tags: ["Friends", "Servers"],
    authors: [Devs.Dolfies],
    isVencord: true,
    settings,

    toolboxActions: { "Implicit relationships": openImplicit },

    headerBarButton: {
        location: "friends",
        icon: "icons/Friends.svg",
        render: () => ({ icon: "icons/Friends.svg", tooltip: t("Implicit"), onClick: openImplicit }),
    },

    gateway: {
        RELATIONSHIP_ADD: draw,
        RELATIONSHIP_REMOVE: draw,
    },

    stop() {
        modal?.close();
        modal = undefined;
        people = undefined;
        learned.clear();
    },
});
