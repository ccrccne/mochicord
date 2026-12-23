import { ChannelStore, GuildStore, RelationshipStore, UserStore } from "@api/Stores";
import { t } from "@utils/i18n";
import { openChannel, openExternal } from "@utils/native";

const DM = 1;
const GROUP = 3;

export interface MessagePlace {
    id: string;
    channelId: string;
    guildId: string | null;
}

/** Compares Discord ids, which are too big for a Number. */
export function compareIds(a: string, b: string): number {
    if (a.length !== b.length) return a.length - b.length;
    return a < b ? -1 : a > b ? 1 : 0;
}

/** Lower case letters without accents or decoration. */
export const plain = (text: string) => text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export const isBlocked = (userId: string) => RelationshipStore.getRelationship(userId)?.type === 2;

/** The names a user goes by, the one to show first. */
export function userNames(userId: string): string[] {
    const user = UserStore.getUser(userId);
    return [RelationshipStore.getRelationship(userId)?.nickname, user?.global_name, user?.globalName, user?.username]
        .filter((name): name is string => typeof name === "string" && name !== "");
}

export function recipientIds(channel: Record<string, any> | undefined): string[] {
    const list: unknown[] = channel?.recipient_ids ?? channel?.recipients ?? [];
    return list.map((user: any) => String(user?.id ?? user));
}

export function channelName(channelId: string, guildId: string | null): string {
    const channel = ChannelStore.getChannel(channelId);
    if (guildId) return `${GuildStore.getGuild(guildId)?.name ?? t("Server")} › #${channel?.name || t("channel")}`;
    if (channel?.name) return t("Group · {}", channel.name);
    const names = recipientIds(channel).map(id => userNames(id)[0] ?? id);
    if (!names.length) return t("Direct message");
    return names.length > 1 ? t("Group · {}", names.join(", ")) : t("DM with {}", names[0]);
}

/** Every DM and group, the most recent first. */
export function directChannels(): string[] {
    const last = new Map<string, string>();
    // Phoenix may only hear about the chats that changed, its cache knows the rest.
    for (const dm of equicord.stores.cachedDmSummaries()) last.set(dm.channel_id, dm.id);
    for (const channel of ChannelStore.getPrivateChannels()) {
        if (channel.type === DM || channel.type === GROUP) last.set(channel.id, String(channel.last_message_id ?? "0"));
    }
    return [...last].sort((a, b) => compareIds(b[1], a[1])).map(([id]) => id);
}

export function jumpTo({ id, channelId, guildId }: MessagePlace): void {
    if (openChannel) openChannel(channelId, guildId, id);
    else openExternal?.(`discord://-/channels/${guildId ?? "@me"}/${channelId}/${id}`);
}

export function formatDate(time: number): string {
    const date = new Date(time);
    const two = (value: number) => String(value).padStart(2, "0");
    const clock = `${two(date.getHours())}:${two(date.getMinutes())}`;
    if (new Date().toDateString() === date.toDateString()) return clock;
    const month = t("Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec").split(" ")[date.getMonth()];
    return `${date.getDate()} ${month} ${date.getFullYear()}, ${clock}`;
}
