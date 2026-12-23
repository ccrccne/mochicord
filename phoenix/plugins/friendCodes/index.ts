import { RestAPI } from "@api/RestAPI";
import { copyToClipboard } from "@utils/clipboard";
import { Devs } from "@utils/constants";
import { t } from "@utils/i18n";
import { openModal } from "@utils/modal";
import { showToast } from "@utils/native";
import definePlugin from "@utils/types";

const URL = "/users/@me/invites";

interface FriendInvite {
    code: string;
    uses: number;
    max_uses: number;
    expires_at: string;
}

let invites: FriendInvite[] | undefined;
let failed = false;
let modal: Equicord.CustomModalHandle | undefined;

const text = (value: string): Equicord.UiNode => ({ type: "text", text: value, color: "muted" });

function body(): Equicord.UiNode {
    const rows = (invites ?? []).map((invite): Equicord.UiNode => ({
        type: "row", gap: 12, align: "center", padding: 8, radius: 8, hover: true,
        children: [
            {
                type: "stack", gap: 2, flexGrow: 1,
                children: [
                    { type: "text", text: `discord.gg/${invite.code}`, weight: 600 },
                    { type: "markdown", text: `${t("Expires")} <t:${Math.floor(Date.parse(invite.expires_at) / 1000)}:R> · ${t("{} of {} uses", invite.uses, invite.max_uses)}`, size: 12, color: "muted" },
                ],
            },
            { type: "button", id: `copy-${invite.code}`, label: t("Copy"), size: "small", action: `copy:${invite.code}` },
        ],
    }));
    return {
        type: "stack", gap: 12,
        children: [
            text(t("Send a code to someone and they can add you as a friend.")),
            ...failed ? [text(t("Discord did not answer. Try again in a moment."))] : [],
            ...!invites && !failed ? [text(t("Loading…"))] : [],
            ...invites && !invites.length ? [text(t("You have no friend codes."))] : [],
            ...rows,
        ],
    };
}

const footer = (): Equicord.CustomModalFooterButton[] => [
    { id: "revoke", label: t("Revoke all"), variant: "danger_secondary", action: "revoke", disabled: !invites?.length },
    { id: "create", label: t("Create a friend code"), variant: "primary", action: "create" },
];

const draw = () => modal?.update({ body: body(), footer: footer() });

async function ask(request: () => Promise<void>) {
    failed = false;
    await request().catch(() => { failed = true; });
    draw();
}

const load = () => ask(async () => {
    const answer = await RestAPI.get<FriendInvite[]>(URL);
    invites = Array.isArray(answer.body) ? answer.body : [];
});

function onAction(action: string) {
    const [name, code] = action.split(":");
    if (name === "copy" && copyToClipboard?.(`https://discord.gg/${code}`)) showToast?.(t("Link copied"), "success");
    if (name === "create") {
        void ask(async () => {
            const { body: invite } = await RestAPI.post<FriendInvite>({ url: URL, body: {} });
            invites = [...invites ?? [], invite];
        });
    }
    if (name === "revoke") {
        void ask(async () => {
            await RestAPI.del(URL);
            invites = [];
        });
    }
}

function openCodes() {
    modal?.close();
    const opened = openModal({
        title: t("Friend codes"),
        size: "md",
        body: body(),
        footer: footer(),
        onAction,
        onClose() {
            if (modal === opened) modal = undefined;
        },
    });
    modal = opened;
    void load();
}

definePlugin({
    name: "FriendCodes",
    description: "Generate FriendCodes to easily add friends",
    tags: ["Friends", "Utility"],
    authors: [Devs.HypedDomi],

    toolboxActions: { "Friend codes": openCodes },

    headerBarButton: {
        location: "friends",
        icon: "icons/Link.svg",
        render: () => ({ icon: "icons/Link.svg", tooltip: t("Friend codes"), onClick: openCodes }),
    },

    stop() {
        modal?.close();
        modal = undefined;
        invites = undefined;
    },
});
