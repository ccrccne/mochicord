import { addMessageAccessory, removeMessageAccessory } from "@api/MessageAccessories";
import { updateMessage } from "@api/MessageUpdater";
import { RestAPI } from "@api/RestAPI";
import { definePluginSettings } from "@api/Settings";
import { ChannelStore, PermissionStore, UserStore } from "@api/Stores";
import { Devs, PermissionsBits } from "@utils/constants";
import definePlugin, { OptionType } from "@utils/types";

const settings = definePluginSettings({
    clickableAvatars: {
        hidden: true,
        description: "While this is enabled, clicking a reacting user's avatar will open their profile instead of adding the reaction",
        type: OptionType.BOOLEAN,
        default: true,
        restartNeeded: true,
    },
    reactionLimit: {
        description: "Only show for messages with at most this many reactions",
        type: OptionType.SLIDER,
        markers: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
        default: 8,
    },
    reactorLimit: {
        description: "Only show for reactions with at most this many users who reacted (0 to always show)",
        type: OptionType.NUMBER,
        default: 0,
    },
    disableReadOnlyChannels: {
        description: "Disable showing for messages sent in channels that you cannot send messages, such as announcement channels",
        type: OptionType.BOOLEAN,
        default: false,
    },
});

interface Reaction {
    emoji: { id?: string | null; name: string; };
    count: number;
}

const SHOWN = 5;
const PAUSE = 250;
const MAX_MESSAGES = 300;

/** What changed after the message was loaded, by message. */
const live = new Map<string, Reaction[]>();
interface Person {
    id: string;
    username?: string;
    avatar?: string | null;
}

const people = new Map<string, Map<string, Person[]>>();
const waiting = new Set<string>();
let queue = Promise.resolve();
let active = false;

const keyOf = (emoji: Reaction["emoji"]) => emoji.id ? `${emoji.name}:${emoji.id}` : emoji.name;

function forget() {
    for (const map of [live, people] as Map<string, unknown>[]) {
        while (map.size > MAX_MESSAGES) map.delete(map.keys().next().value!);
    }
}

/** One request at a time with a pause in between, so scrolling never floods Discord. */
function fetchPeople(channelId: string, messageId: string, emoji: Reaction["emoji"]) {
    const key = keyOf(emoji);
    const id = `${messageId} ${key}`;
    if (waiting.has(id)) return;
    waiting.add(id);
    queue = queue.then(async () => {
        if (!active) return;
        try {
            const { body } = await RestAPI.get<Person[]>(`/channels/${channelId}/messages/${messageId}/reactions/${encodeURIComponent(key)}?limit=${SHOWN}&type=0`);
            if (!people.has(messageId)) people.set(messageId, new Map());
            people.get(messageId)!.set(key, body.map(({ id, username, avatar }) => ({ id, username, avatar })));
            forget();
            updateMessage(channelId, messageId);
        } catch {
            // Discord did not answer. It is asked again when the message is drawn again.
        } finally {
            waiting.delete(id);
        }
        await new Promise<void>(resolve => setTimeout(resolve, PAUSE));
    });
}

const personOf = (id: string): Person => {
    const user = UserStore.getUser(id);
    return { id, username: user?.username, avatar: user?.avatar };
};

function avatarUrl({ id, avatar }: Person) {
    return avatar
        ? `https://cdn.discordapp.com/avatars/${id}/${avatar}.png?size=32`
        : `https://cdn.discordapp.com/embed/avatars/${Number((BigInt(id) >> 22n) % 6n)}.png`;
}

function change(data: Record<string, any>, by: 1 | -1) {
    const { channel_id: channelId, message_id: messageId, user_id: userId, emoji } = data;
    const known = people.get(messageId);
    if (!known || !emoji) return;
    const key = keyOf(emoji);
    const reactions = live.get(messageId);
    const reaction = reactions?.find(r => keyOf(r.emoji) === key);
    if (reaction) reaction.count += by;
    else if (by > 0) reactions?.push({ emoji, count: 1 });
    const users = (known.get(key) ?? []).filter(user => user.id !== userId);
    known.set(key, by > 0 ? [...users, personOf(userId)].slice(0, SHOWN) : users);
    updateMessage(channelId, messageId);
}

function clear(data: Record<string, any>) {
    if (!people.has(data.message_id)) return;
    const reactions = live.get(data.message_id);
    if (reactions) live.set(data.message_id, data.emoji ? reactions.filter(r => keyOf(r.emoji) !== keyOf(data.emoji)) : []);
    updateMessage(data.channel_id, data.message_id);
}

definePlugin({
    name: "WhoReacted",
    description: "Renders the avatars of users who reacted to a message",
    tags: ["Reactions", "Chat", "Appearance"],
    authors: [Devs.Ven, Devs.KannaDev, Devs.newwares, Devs.paige, Devs.BioTomateDE],
    isVencord: true,
    settings,

    start() {
        active = true;
        addMessageAccessory("WhoReacted", ({ message, channelId, messageId }) => {
            if (!live.has(messageId)) {
                if (!message.reactions?.length) return null;
                live.set(messageId, message.reactions.map((r: Reaction) => ({ emoji: r.emoji, count: r.count })));
                if (!people.has(messageId)) people.set(messageId, new Map());
                forget();
            }
            const { reactionLimit, reactorLimit, disableReadOnlyChannels } = settings.store;
            const reactions = live.get(messageId)!.filter(r => r.count > 0);
            if (!reactions.length || reactions.length > reactionLimit) return null;
            if (disableReadOnlyChannels) {
                const channel = ChannelStore.getChannel(channelId);
                if (channel?.guild_id && !PermissionStore.can(PermissionsBits.SEND_MESSAGES, channel)) return null;
            }
            const rows: Equicord.UiNode[] = [];
            for (const { emoji, count } of reactions) {
                if (reactorLimit > 0 && count > reactorLimit) continue;
                const users = people.get(messageId)?.get(keyOf(emoji));
                if (!users) {
                    fetchPeople(channelId, messageId, emoji);
                    continue;
                }
                if (!users.length) continue;
                const children: Equicord.UiNode[] = [
                    emoji.id
                        ? { type: "image", src: `https://cdn.discordapp.com/emojis/${emoji.id}.png?size=32`, size: 14 }
                        : { type: "text", text: emoji.name, size: 12 },
                    ...users.map((user): Equicord.UiNode => ({ type: "image", src: avatarUrl(user), size: 16, radius: 8 })),
                ];
                if (count > users.length) children.push({ type: "text", text: `+${count - users.length}`, size: 12, color: "muted" });
                rows.push({ type: "row", gap: 3, align: "center", children });
            }
            return rows.length ? { type: "row", gap: 10, wrap: true, align: "center", children: rows } : null;
        });
    },

    stop() {
        active = false;
        removeMessageAccessory("WhoReacted");
        live.clear();
        people.clear();
        waiting.clear();
    },

    gateway: {
        MESSAGE_REACTION_ADD: (data: Record<string, any>) => change(data, 1),
        MESSAGE_REACTION_REMOVE: (data: Record<string, any>) => change(data, -1),
        MESSAGE_REACTION_REMOVE_ALL: clear,
        MESSAGE_REACTION_REMOVE_EMOJI: clear,
    },
});
