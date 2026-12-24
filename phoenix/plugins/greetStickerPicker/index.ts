import { addContextMenuItem } from "@api/ContextMenu";
import { RestAPI } from "@api/RestAPI";
import { definePluginSettings } from "@api/Settings";
import { ChannelStore } from "@api/Stores";
import { Devs } from "@utils/constants";
import { t } from "@utils/i18n";
import { openModal } from "@utils/modal";
import definePlugin, { OptionType } from "@utils/types";

/** The stickers Discord greets with. */
const WELCOME_STICKERS = [
    { id: "749054660769218631", name: "Wumpus" },
    { id: "751606379340365864", name: "Nelly" },
    { id: "754108890559283200", name: "Clyde" },
    { id: "816087792291282944", name: "Doggo" },
    { id: "781291131828699156", name: "Choco" },
];
const MOST_AT_ONCE = 3;

const settings = definePluginSettings({
    greetMode: {
        type: OptionType.SELECT,
        options: [
            { label: "Greet (you can only greet 3 times)", value: "Greet", default: true },
            { label: "Normal Message (you can greet spam)", value: "Message" },
        ],
        description: "Choose the greet mode",
    },
}).withPrivateSettings<{
    multiGreetChoices?: string[];
    unholyMultiGreetEnabled?: boolean;
}>();

const cleanups: (() => void)[] = [];
let active = false;
let modal: Equicord.CustomModalHandle | undefined;

function readConfiguredChoices(): string[] {
    const raw = settings.store.multiGreetChoices as unknown;
    const list = Array.isArray(raw)
        ? raw.map(v => String(v).trim()).filter(Boolean)
        : typeof raw === "string"
            ? raw.split(/[\s,]+/).map(v => v.trim()).filter(Boolean)
            : [];
    return [...new Set(list)].slice(0, MOST_AT_ONCE);
}

function pickSticker(channelId: string, messageId: string) {
    function contents() {
        const multi = Boolean(settings.store.unholyMultiGreetEnabled);
        const chosen = readConfiguredChoices();
        const rows = WELCOME_STICKERS.map(({ id, name }): Equicord.UiNode => multi
            ? { type: "checkbox", label: name, value: chosen.includes(id), action: `choose:${id}` }
            : { type: "button", id: `greet-${id}`, label: name, variant: "secondary", action: `greet:${id}` });
        return {
            title: t("Greet Stickers"),
            body: { type: "stack" as const, gap: 8, children: rows },
            footer: multi ? [{ label: t("Send Greets"), action: "submit", variant: "primary" as const }] : [],
        };
    }
    modal?.close();
    const opened = modal = openModal({
        ...contents(), size: "sm",
        onAction(action) {
            if (!active) return;
            const [kind, id] = action.split(":");
            if (kind === "choose") {
                const chosen = readConfiguredChoices();
                if (chosen.includes(id)) settings.store.multiGreetChoices = chosen.filter(other => other !== id);
                else if (chosen.length < MOST_AT_ONCE) settings.store.multiGreetChoices = [...chosen, id];
                opened.update(contents());
                return;
            }
            const stickers = kind === "greet" ? [id] : kind === "submit" ? readConfiguredChoices() : [];
            if (!stickers.length) return;
            opened.close();
            sendStickers(channelId, stickers, messageId);
        },
    });
}

function sendStickers(channelId: string, stickerIds: string[], replyId?: string) {
    const ids = [...new Set(stickerIds.map(id => id.trim()).filter(Boolean))];
    const normalMessage = settings.store.greetMode === "Message" || ids.length > 1;
    const limit = settings.store.unholyMultiGreetEnabled ? MOST_AT_ONCE : 1;
    if (!ids.length || ids.length > limit || ids.some(id => !/^\d{17,20}$/.test(id))) return;
    const isReplyGreet = !normalMessage && Boolean(replyId);
    const guildId = ChannelStore.getChannel(channelId)?.guild_id;
    const messageReference = replyId && normalMessage
        ? {
            type: 0,
            channel_id: channelId,
            message_id: replyId,
            ...(guildId ? { guild_id: guildId } : {}),
        }
        : undefined;
    const url = normalMessage
        ? `/channels/${channelId}/messages`
        : isReplyGreet
            ? `/channels/${channelId}/messages/${replyId}/greet`
            : `/channels/${channelId}/greet`;
    const body = isReplyGreet
        ? { sticker_ids: ids }
        : {
            ...(normalMessage ? { content: "", tts: false } : {}),
            sticker_ids: ids,
            ...(messageReference ? { message_reference: messageReference, allowed_mentions: { parse: [], replied_user: true } } : {}),
        };
    void RestAPI.post({ url, body });
}

definePlugin({
    name: "GreetStickerPicker",
    description: "Allows you to use any greet sticker instead of only the random one by right-clicking the 'Wave to say hi!' button",
    tags: ["Emotes", "Customisation"],
    authors: [Devs.Ven],
    isVencord: true,
    settings,

    start() {
        active = true;
        cleanups.push(
            addContextMenuItem("message", {
                id: "greet-with-sticker",
                label: "Reply with greet sticker",
                icon: "icons/Sticker.svg",
                onClick(event) {
                    const { channelId, messageId } = event;
                    if (!channelId || !messageId) return;
                    pickSticker(channelId, messageId);
                },
            }),
        );
    },

    stop() {
        active = false;
        modal?.close();
        modal = undefined;
        while (cleanups.length) cleanups.pop()?.();
    },
});
