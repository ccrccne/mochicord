import { RestAPI } from "@api/RestAPI";
import { RelationshipStore, UserStore } from "@api/Stores";
import { copyToClipboard } from "@utils/clipboard";
import { EquicordDevs } from "@utils/constants";
import { t } from "@utils/i18n";
import { confirmAction, openModal } from "@utils/modal";
import { openProfile, showToast } from "@utils/native";
import { plain, userNames } from "@utils/places";
import definePlugin from "@utils/types";

const MAX_RESULTS = 80;

let query = "";
let modal: Equicord.CustomModalHandle | undefined;

function blockedPeople() {
    const wanted = plain(query.trim().replace(/^@/, ""));
    return RelationshipStore.getBlocked()
        .map(relation => {
            const id = String(relation.user_id ?? relation.id);
            const user = relation.user ?? UserStore.getUser(id);
            const names = [...new Set([...userNames(id), user?.global_name, user?.username].filter(Boolean) as string[])];
            return { id, names };
        })
        .filter(({ id, names }) => !wanted || id === wanted || names.some(name => plain(name).includes(wanted)))
        .sort((a, b) => (a.names[0] ?? a.id).localeCompare(b.names[0] ?? b.id));
}

function body(): Equicord.UiNode {
    const people = blockedPeople();
    return {
        type: "stack", gap: 12,
        children: [
            { type: "input", id: "query", value: query, placeholder: t("Name or ID…"), action: "query" },
            { type: "text", text: t("{} blocked people", people.length), size: 12, color: "muted" },
            {
                type: "scroll", id: "blocked", height: 380, gap: 2,
                children: people.slice(0, MAX_RESULTS).map(({ id, names }): Equicord.UiNode => ({
                    type: "row", gap: 12, align: "center", padding: 8, radius: 8, hover: true,
                    children: [
                        { type: "avatar", userId: id, name: names[0] ?? id, size: 32 },
                        {
                            type: "stack", gap: 2, flexGrow: 1,
                            children: [
                                { type: "text", text: names[0] ?? id, weight: 600 },
                                ...names[1] ? [{ type: "text" as const, text: `@${names[1]}`, size: 12, color: "muted" }] : [],
                            ],
                        },
                        ...openProfile ? [{ type: "button" as const, id: `profile-${id}`, label: "View Profile", variant: "secondary" as const, size: "small" as const, action: `profile:${id}` }] : [],
                        { type: "button", id: `id-${id}`, label: "Copy ID", variant: "secondary", size: "small", action: `id:${id}` },
                        { type: "button", id: `unblock-${id}`, label: t("Unblock"), variant: "danger_secondary", size: "small", action: `unblock:${id}` },
                    ],
                })),
            },
        ],
    };
}

const draw = () => void modal?.update({ body: body() });

function onAction(action: string, value = "") {
    if (action === "query") {
        query = value;
        return draw();
    }
    const [name, id] = action.split(":");
    if (name === "profile") {
        modal?.close();
        openProfile?.(id);
    }
    if (name === "id" && copyToClipboard?.(id)) showToast?.(t("ID copied"), "success");
    if (name === "unblock") {
        const who = userNames(id)[0] ?? id;
        confirmAction({
            title: t("Unblock {}?", who),
            body: t("They will be able to write to you again."),
            confirmText: t("Unblock"),
            onConfirm() {
                RestAPI.del(`/users/@me/relationships/${id}`).then(draw, () => showToast?.(t("Discord did not answer. Try again in a moment."), "danger"));
            },
        });
    }
}

function openBlocked() {
    modal?.close();
    query = "";
    const opened = openModal({
        title: t("Blocked people"),
        size: "md",
        body: body(),
        footer: [{ id: "close", label: "Close", variant: "secondary", action: "__eq_close__" }],
        onAction,
        onClose() {
            if (modal === opened) modal = undefined;
        },
    });
    modal = opened;
}

definePlugin({
    name: "BetterBlockedUsers",
    description: "Adds a list of the people you blocked to the Friends page, with a search",
    tags: ["Friends", "Utility"],
    authors: [EquicordDevs.TheArmagan],

    toolboxActions: { "Blocked people": openBlocked },

    headerBarButton: {
        location: "friends",
        icon: "icons/MagnifyingGlass.svg",
        render: () => ({ icon: "icons/MagnifyingGlass.svg", tooltip: t("Blocked people"), onClick: openBlocked }),
    },

    gateway: {
        RELATIONSHIP_ADD: draw,
        RELATIONSHIP_REMOVE: draw,
    },

    stop() {
        modal?.close();
        modal = undefined;
    },
});
