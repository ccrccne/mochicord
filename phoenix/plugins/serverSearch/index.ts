import { addServerListElement } from "@api/ServerList";
import { ChannelStore, GuildStore, PermissionStore } from "@api/Stores";
import { EquicordDevs, PermissionsBits } from "@utils/constants";
import { t } from "@utils/i18n";
import { openModal } from "@utils/modal";
import { openChannel } from "@utils/native";
import { plain } from "@utils/places";
import definePlugin from "@utils/types";

const MAX_RESULTS = 50;
const TEXT_CHANNELS = [0, 5];

interface Server {
    id: string;
    name: string;
    icon?: string | null;
}

let servers: Server[] = [];
let query = "";
let modal: Equicord.CustomModalHandle | undefined;
let removeButton: (() => void) | undefined;
/** The last channel you had open in each server. */
const lastChannels = new Map<string, string>();

function found(): Server[] {
    const wanted = plain(query.trim());
    return servers
        .map(server => {
            const name = plain(server.name);
            const initials = name.split(/[^\p{L}\p{N}]+/u).map(word => word[0] ?? "").join("");
            const score = !wanted ? 1 : name.startsWith(wanted) ? 4 : name.includes(` ${wanted}`) ? 3 : name.includes(wanted) ? 2 : initials.startsWith(wanted) ? 1 : 0;
            return { server, score };
        })
        .filter(({ score }) => score > 0)
        .sort((a, b) => b.score - a.score || a.server.name.localeCompare(b.server.name))
        .slice(0, MAX_RESULTS)
        .map(({ server }) => server);
}

function body(): Equicord.UiNode {
    const results = found();
    return {
        type: "stack", gap: 12,
        children: [
            { type: "input", id: "query", value: query, placeholder: t("Server name…"), action: "query" },
            ...results.length ? [] : [{ type: "text" as const, text: t("No server has that name."), color: "muted" }],
            {
                type: "scroll", id: "servers", height: 380, gap: 2,
                children: results.map(({ id, name, icon }): Equicord.UiNode => ({
                    type: "row", gap: 12, align: "center", padding: 8, radius: 8, hover: true, action: `open:${id}`,
                    children: [
                        icon
                            ? { type: "image", src: `https://cdn.discordapp.com/icons/${id}/${icon}.png?size=64`, size: 32, radius: 10 }
                            : { type: "avatar", name, size: 32 },
                        { type: "text", text: name, weight: 600 },
                    ],
                })),
            },
        ],
    };
}

function channelToOpen(guildId: string): string | undefined {
    const last = lastChannels.get(guildId);
    if (last && ChannelStore.getChannel(last)) return last;
    const channels: Record<string, any>[] = (GuildStore.getGuild(guildId)?.channels ?? [])
        .filter((channel: Record<string, any>) => TEXT_CHANNELS.includes(channel.type));
    channels.sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
    const visible = channels.find(channel => PermissionStore.can(PermissionsBits.VIEW_CHANNEL, { ...channel, guild_id: guildId }));
    return (visible ?? channels[0])?.id;
}

function onAction(action: string, value = "") {
    if (action === "query") {
        query = value;
        modal?.update({ body: body() });
        return;
    }
    const guildId = action.split(":")[1];
    const channelId = channelToOpen(guildId);
    if (!channelId) return;
    modal?.close();
    openChannel?.(channelId, guildId);
}

function openSearch() {
    modal?.close();
    query = "";
    servers = GuildStore.getGuilds().map(guild => ({ id: guild.id, name: String(guild.name ?? guild.id), icon: guild.icon }));
    const opened = openModal({
        title: t("Find a server"),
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
    name: "ServerSearch",
    description: "Navigate your servers better with a quick search button",
    tags: ["Shortcuts", "Servers"],
    authors: [EquicordDevs.camila314],

    toolboxActions: { "Find a server": openSearch },

    gateway: {
        "equicord:channel-select"(data: Record<string, any>) {
            const channelId = data.channelId ?? data.channel_id;
            const guildId = data.guildId ?? data.guild_id ?? ChannelStore.getChannel(String(channelId))?.guild_id;
            if (channelId && guildId) lastChannels.set(String(guildId), String(channelId));
        },
    },

    start() {
        removeButton = addServerListElement("server-search", {
            icon: "icons/MagnifyingGlass.svg",
            label: t("Find a server"),
            tooltip: t("Find a server"),
            onClick: openSearch,
        });
    },

    stop() {
        removeButton?.();
        removeButton = undefined;
        modal?.close();
        modal = undefined;
        lastChannels.clear();
    },
});
