import * as DataStore from "@api/DataStore";
import { addKeyListener, type KeyboardEvent, removeKeyListener } from "@api/Keyboard";
import { definePluginSettings } from "@api/Settings";
import { UserStore } from "@api/Stores";
import { Devs } from "@utils/constants";
import { t } from "@utils/i18n";
import { confirmAction, openModal } from "@utils/modal";
import { openDm } from "@utils/people";
import { plain, userNames } from "@utils/places";
import definePlugin, { OptionType } from "@utils/types";

const STORE_KEY = "vc-friendtags-tags";
let tagsMap: Record<string, string[]> = {};
let draftTag = "";
const draftUsersByTag: Record<string, string> = {};
const draftRenameByTag: Record<string, string> = {};
let started = false;

function normalizeTag(raw: string): string {
    const tag = raw.trim().replace(/^&/, "").replace(/\s+/g, " ").trim().toLowerCase();
    if (!tag || tag.length > 32 || tag.includes("&") || tag.includes(":")) return "";
    if (Object.hasOwn(Object.prototype, tag) || tag === "__proto__" || tag === "constructor" || tag === "prototype") return "";
    return tag;
}

function saveTags(): void {
    void DataStore.set(STORE_KEY, JSON.stringify(Object.entries(tagsMap).map(([tagName, userIds]) => ({ tagName, userIds }))));
}

function toggleUserInTag(tag: string, userId: string): boolean {
    if (!Object.hasOwn(tagsMap, tag)) return false;
    const members = new Set(tagsMap[tag]);
    const removing = members.has(userId);
    if (removing) members.delete(userId);
    else members.add(userId);
    tagsMap[tag] = [...members];
    saveTags();
    return !removing;
}

const settings = definePluginSettings({
    tagConfiguration: {
        type: OptionType.COMPONENT,
        description: "The tag configuration component",
        render(): Equicord.UiNode {
            const cards: Equicord.UiNode[] = Object.entries(tagsMap).map(([tag, ids]) => {
                const userButtons: Equicord.UiNode[] = ids.map(uid => {
                    const u = UserStore.getUser(uid);
                    const label = u?.global_name || u?.username || uid;
                    return {
                        type: "button",
                        id: `remove-user-${tag}-${uid}`,
                        label,
                        tooltip: `Remove ${label} from &${tag}`,
                        icon: "icons/XSmall.svg",
                        variant: "secondary",
                        size: "small",
                        action: `remove-user:${tag}:${uid}`,
                    };
                });
                return {
                    type: "card",
                    gap: 6,
                    bordered: true,
                    children: [
                        {
                            type: "row",
                            gap: 8,
                            justify: "between",
                            children: [
                                { type: "text", text: `&${tag} (${ids.length})`, weight: 600 },
                                {
                                    type: "button",
                                    id: `remove-${tag}`,
                                    label: "Remove",
                                    icon: "icons/Trash.svg",
                                    variant: "danger_secondary",
                                    size: "small",
                                    action: `remove:${tag}`,
                                },
                            ],
                        },
                        {
                            type: "row",
                            gap: 6,
                            children: [
                                {
                                    type: "input",
                                    id: `rename-input-${tag}`,
                                    value: draftRenameByTag[tag] ?? tag,
                                    placeholder: "Tag name",
                                    action: `draft-rename:${tag}`,
                                },
                                {
                                    type: "button",
                                    id: `rename-btn-${tag}`,
                                    label: "Rename",
                                    icon: "icons/Pencil.svg",
                                    variant: "secondary",
                                    size: "small",
                                    action: `rename:${tag}`,
                                },
                            ],
                        },
                        ...(userButtons.length
                            ? [{ type: "row" as const, gap: 6, wrap: true, children: userButtons }]
                            : [{ type: "text" as const, text: "No users tagged yet.", color: "muted" as const }]),
                        {
                            type: "row",
                            gap: 6,
                            children: [
                                {
                                    type: "input",
                                    id: `users-input-${tag}`,
                                    value: draftUsersByTag[tag] ?? "",
                                    placeholder: "User ID(s), comma-separated",
                                    action: `draft-users:${tag}`,
                                },
                                {
                                    type: "button",
                                    id: `add-users-${tag}`,
                                    label: "Add",
                                    icon: "icons/PlusSmall.svg",
                                    variant: "secondary",
                                    size: "small",
                                    action: `add-users:${tag}`,
                                },
                            ],
                        },
                    ],
                };
            });
            return {
                type: "stack",
                gap: 8,
                children: [
                    ...cards,
                    { type: "divider" },
                    {
                        type: "row",
                        gap: 8,
                        children: [
                            { type: "input", id: "new-tag", value: draftTag, placeholder: "New tag name", action: "tag-name" },
                            { type: "button", id: "add-tag", label: "Add Tag", icon: "icons/PlusSmall.svg", variant: "primary", size: "small", action: "add" },
                        ],
                    },
                ],
            };
        },
        onAction(action: string, value?: string) {
            if (action === "tag-name") {
                draftTag = value ?? "";
            } else if (action === "add") {
                const tag = normalizeTag(draftTag);
                if (!tag || Object.hasOwn(tagsMap, tag)) return;
                tagsMap[tag] = [];
                draftTag = "";
                saveTags();
            } else if (action.startsWith("draft-rename:")) {
                const tag = action.slice("draft-rename:".length);
                draftRenameByTag[tag] = value ?? "";
            } else if (action.startsWith("rename:")) {
                const oldTag = action.slice("rename:".length);
                const newTag = normalizeTag(draftRenameByTag[oldTag] ?? "");
                if (!Object.hasOwn(tagsMap, oldTag) || !newTag || newTag === oldTag || Object.hasOwn(tagsMap, newTag)) return;
                tagsMap[newTag] = tagsMap[oldTag];
                delete tagsMap[oldTag];
                delete draftRenameByTag[oldTag];
                if (Object.hasOwn(draftUsersByTag, oldTag)) {
                    draftUsersByTag[newTag] = draftUsersByTag[oldTag];
                    delete draftUsersByTag[oldTag];
                }
                saveTags();
            } else if (action.startsWith("draft-users:")) {
                const tag = action.slice("draft-users:".length);
                draftUsersByTag[tag] = value ?? "";
            } else if (action.startsWith("add-users:")) {
                const tag = action.slice("add-users:".length);
                if (!Object.hasOwn(tagsMap, tag)) return;
                const raw = draftUsersByTag[tag] ?? "";
                const ids = raw.split(",").map(s => s.replace(/\D/g, "").trim()).filter(Boolean);
                if (!ids.length) return;
                const members = new Set(tagsMap[tag]);
                for (const id of ids) members.add(id);
                tagsMap[tag] = [...members];
                draftUsersByTag[tag] = "";
                saveTags();
            } else if (action.startsWith("remove-user:")) {
                const rest = action.slice("remove-user:".length);
                const sep = rest.indexOf(":");
                if (sep === -1) return;
                const tag = rest.slice(0, sep);
                const uid = rest.slice(sep + 1);
                if (!Object.hasOwn(tagsMap, tag)) return;
                tagsMap[tag] = tagsMap[tag].filter(id => id !== uid);
                saveTags();
            } else if (action.startsWith("remove:")) {
                const tag = action.slice(7);
                if (!Object.hasOwn(tagsMap, tag)) return;
                confirmAction({
                    title: "Remove Tag",
                    body: `Remove &${tag} from all friends?`,
                    confirmText: "Remove Tag",
                    onConfirm() {
                        delete tagsMap[tag];
                        delete draftUsersByTag[tag];
                        delete draftRenameByTag[tag];
                        saveTags();
                    },
                });
            }
        },
    },
});

let query = "";
let finder: Equicord.CustomModalHandle | undefined;

function finderBody(): Equicord.UiNode {
    const wanted = plain(query.trim().replace(/^&/, ""));
    const rows: Equicord.UiNode[] = [];
    for (const [tag, users] of Object.entries(tagsMap)) {
        const whole = plain(tag).includes(wanted);
        const people = users.map(id => ({ id, name: userNames(id)[0] ?? id })).filter(({ name }) => whole || plain(name).includes(wanted));
        if (!people.length) continue;
        rows.push({ type: "text", text: `&${tag}`, size: 12, weight: 600, color: "muted" });
        for (const { id, name } of people) {
            rows.push({
                type: "row", gap: 12, align: "center", padding: 6, radius: 8, hover: true, action: `dm:${id}`,
                children: [{ type: "avatar", userId: id, name, size: 28 }, { type: "text", text: name }],
            });
        }
    }
    return {
        type: "stack", gap: 12,
        children: [
            { type: "input", id: "query", value: query, placeholder: t("Tag or name…"), action: "query" },
            ...rows.length ? [] : [{ type: "text" as const, text: Object.keys(tagsMap).length ? t("Nobody has that tag.") : t("You have no tags. Make one in this plugin's settings, then right-click a friend."), color: "muted" }],
            { type: "scroll", id: "people", height: 360, gap: 2, children: rows },
        ],
    };
}

function openFinder() {
    finder?.close();
    query = "";
    const opened = openModal({
        title: t("Friends by tag"),
        size: "md",
        body: finderBody(),
        onAction(action, value = "") {
            if (action === "query") {
                query = value;
                opened.update({ body: finderBody() });
            } else if (action.startsWith("dm:")) {
                opened.close();
                void openDm(action.slice(3));
            }
        },
        onClose() {
            if (finder === opened) finder = undefined;
        },
    });
    finder = opened;
}

function onKey(event: KeyboardEvent) {
    if (!event.ctrlKey || !event.shiftKey || event.altKey || event.code !== "KeyG" || event.repeat) return;
    event.preventDefault();
    openFinder();
}

definePlugin({
    name: "FriendTags",
    description: "Puts tags on your friends and finds them by tag with Ctrl+Shift+G",
    tags: ["Shortcuts"],
    authors: [Devs.Samwich],
    settings,
    contextMenus: {
        "user-context": (children, { userId }) => {
            if (!userId) return;
            children.push({
                id: "vc-tag-group",
                label: "Tag",
                children: Object.keys(tagsMap).map(tag => ({
                    id: `vc-tag-${tag}`,
                    label: `${tagsMap[tag].includes(userId) ? "Remove from" : "Add to"} ${tag}`,
                    onClick: () => toggleUserInTag(tag, userId),
                })),
            });
        },
    },

    toolboxActions: { "Friends by tag": openFinder },

    async start() {
        started = true;
        addKeyListener("keydown", onKey);
        const saved = await DataStore.get<string>(STORE_KEY);
        if (!started || typeof saved !== "string") return;
        try {
            const parsed: { tagName: string; userIds: string[]; }[] = JSON.parse(saved);
            tagsMap = Object.fromEntries(parsed.filter(tag => normalizeTag(tag.tagName) && Array.isArray(tag.userIds)).map(tag => [normalizeTag(tag.tagName), tag.userIds]));
        } catch {}
    },

    stop() {
        started = false;
        removeKeyListener("keydown", onKey);
        finder?.close();
        finder = undefined;
        draftTag = "";
        for (const k of Object.keys(draftUsersByTag)) delete draftUsersByTag[k];
        for (const k of Object.keys(draftRenameByTag)) delete draftRenameByTag[k];
    },
});
