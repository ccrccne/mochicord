import { dispatchGatewayEvent } from "@api/Gateway";
import { definePluginSettings } from "@api/Settings";
import { ChannelStore, GuildStore, UserStore, VoiceStateStore } from "@api/Stores";
import { Devs, EquicordDevs } from "@utils/constants";
import { log } from "@utils/Logger";
import { openExternal } from "@utils/native";
import definePlugin, { OptionType } from "@utils/types";

const VIEW_CHANNEL = 1n << 10n;
const ADMINISTRATOR = 1n << 3n;
/** Discord sent this channel without its real name. */
const OBFUSCATED = 1 << 17;

const ShowMode = {
    LockIcon: 0,
    LockIconRight: 1,
    EyeIconRight: 2,
} as const;

const ChannelStyle = {
    Classic: 0,
    Muted: 1,
} as const;

const ChannelFilter = {
    All: 0,
    VoiceChannels: 1,
    VoiceChannelsWithUsers: 2,
} as const;

const settings = definePluginSettings({
    showNameless: {
        description: "Also show the text channels whose name Discord hides. All of them are called the same.",
        type: OptionType.BOOLEAN,
        default: false,
        restartNeeded: true,
    },
    channelFilter: {
        description: "Which hidden channels to show. Other hidden channels only show their name and topic if Discord didn't hide them, but in voice channels you can still see who's connected.",
        type: OptionType.SELECT,
        options: [
            { label: "All hidden channels", value: ChannelFilter.All, default: true },
            { label: "Only voice and stage channels", value: ChannelFilter.VoiceChannels },
            { label: "Only voice and stage channels with users connected", value: ChannelFilter.VoiceChannelsWithUsers },
        ],
        restartNeeded: true,
    },
    channelStyle: {
        hidden: true,
        description: "The style used to display hidden channels.",
        type: OptionType.SELECT,
        options: [
            { label: "Classic", value: ChannelStyle.Classic, default: true },
            { label: "Muted", value: ChannelStyle.Muted },
        ],
        restartNeeded: true,
    },
    showMode: {
        description: "The mode used to display hidden channels.",
        type: OptionType.SELECT,
        options: [
            { label: "Lock Icon replacing channel icon", value: ShowMode.LockIcon, default: true },
            { label: "Eye icon on the right", value: ShowMode.EyeIconRight },
            { label: "Lock icon on the right", value: ShowMode.LockIconRight },
        ],
        restartNeeded: true,
    },
    limitedFunctionality: {
        type: OptionType.COMPONENT,
        render(): Equicord.UiNode {
            return {
                type: "card",
                gap: 8,
                padding: 12,
                bordered: true,
                children: [
                    { type: "heading", title: "Limited Functionality" },
                    { type: "text", text: "Discord patched most of this plugin's functionality. Hidden channels now show up as \"No Access\" instead, and seeing things like the name, topic, or people with access is no longer possible." },
                    { type: "text", text: "There is nothing we can do to fix this. However, you can still know that channels exist and see who's connected to private voice channels." },
                    { type: "row", children: [{ type: "button", id: "shc-announcement", label: "read their announcement", variant: "secondary", size: "small", action: "announcement" }] },
                ],
            };
        },
        onAction(action: string) {
            if (action === "announcement") openExternal?.("https://docs.discord.com/developers/change-log#channel-obfuscation-for-users-and-bots");
        },
    },
});

/** Roles that do not exist. One of them goes last in a channel this plugin showed, 2 when the name had a lock already. */
const MARK = "1";
const MARK_SAME_NAME = "2";

const selfRolesByGuild = new Map<string, Set<string>>();
const unknownAccessGuilds = new Set<string>();
let cachedSelfId = "";

function toBigInt(val: unknown): bigint {
    if (val === "0" || val === undefined) return 0n;
    if (typeof val === "bigint") return val;
    if (typeof val === "number" && Number.isFinite(val)) return BigInt(Math.trunc(val));
    if (typeof val === "string" && /^\d+$/.test(val)) return BigInt(val);
    return 0n;
}

function getSelfId(override?: string): string {
    if (override) return override;
    if (cachedSelfId) return cachedSelfId;
    const id = UserStore.getCurrentUser()?.id;
    return typeof id === "string" ? id : "";
}

function recordGuildSelfRoles(g: Record<string, any>, selfId?: string, mergedMembers?: any[]): void {
    const gId = typeof g?.id === "string" ? g.id : "";
    const myId = getSelfId(selfId);
    if (!gId || !myId) return;
    let member: any;
    if (Array.isArray(mergedMembers)) {
        member = mergedMembers.find(m => String(m?.user_id ?? m?.user?.id ?? "") === myId);
        if (!member && mergedMembers.length === 1 && Array.isArray(mergedMembers[0]?.roles) && !mergedMembers[0]?.user_id && !mergedMembers[0]?.user?.id) {
            member = mergedMembers[0];
        }
    }
    if (!member && Array.isArray(g.members)) {
        member = g.members.find((m: any) => String(m?.user?.id ?? m?.user_id ?? "") === myId);
    }
    if (member && Array.isArray(member.roles)) {
        selfRolesByGuild.set(gId, new Set(member.roles.map(String)));
    }
}

const Access = {
    Visible: 0,
    Hidden: 1,
    Unknown: 2,
} as const;
type Access = typeof Access[keyof typeof Access];

function selfRoleIds(gId: string, gObj: Record<string, any>, myId: string): Set<string> | undefined {
    const known = selfRolesByGuild.get(gId);
    if (known) return known;
    const members: any[] = Array.isArray(gObj.members) ? gObj.members : [];
    const selfMember = members.find(m => String(m?.user?.id ?? m?.user_id ?? "") === myId);
    if (!Array.isArray(selfMember?.roles)) return undefined;
    const roleIds = new Set<string>(selfMember.roles.map(String));
    selfRolesByGuild.set(gId, roleIds);
    return roleIds;
}

interface GuildAccess {
    roles: Set<string>;
    everyoneLacksView: boolean;
    /** Your permissions in the server before those of a channel. */
    base: bigint;
}
const guildAccesses = new WeakMap<object, GuildAccess>();

function guildAccess(guild: Record<string, any>, gId: string, myId: string): GuildAccess | undefined {
    const roles = selfRoleIds(gId, guild, myId);
    if (!roles || !Array.isArray(guild.roles)) return undefined;
    const known = guildAccesses.get(guild);
    if (known?.roles === roles) return known;
    const everyone = guild.roles.find((r: any) => String(r?.id ?? "") === gId);
    if (!everyone) return undefined;
    let base = toBigInt(everyone.permissions);
    const everyoneLacksView = (base & VIEW_CHANNEL) === 0n;
    for (const r of guild.roles) {
        if (r?.id && roles.has(String(r.id))) base |= toBigInt(r.permissions);
    }
    const access = { roles, everyoneLacksView, base };
    guildAccesses.set(guild, access);
    return access;
}

function channelAccess(
    ch: Record<string, any>,
    guild?: Record<string, any>,
    selfId?: string,
): Access {
    const myId = getSelfId(selfId);
    const gId = String(guild?.id ?? ch.guild_id ?? "");
    const gObj = guild ?? (gId ? GuildStore.getGuild(gId) : undefined);
    if (!myId || !gId || !gObj) return Access.Unknown;

    const ownerId = String(gObj.owner_id ?? gObj.properties?.owner_id ?? "");
    if (!ownerId) return Access.Unknown;
    if (ownerId === myId) return Access.Visible;

    const access = guildAccess(gObj, gId, myId);
    if (!access) return Access.Unknown;
    const rolesSet = access.roles;
    let perms = access.base;
    if ((perms & ADMINISTRATOR) !== 0n) return Access.Visible;

    const overwrites: any[] = Array.isArray(ch.permission_overwrites) ? ch.permission_overwrites : [];
    const everyoneOw = overwrites.find(ow => ow && String(ow.id ?? "") === gId);
    if (everyoneOw) {
        perms &= ~toBigInt(everyoneOw.deny);
        perms |= toBigInt(everyoneOw.allow);
    }

    let roleDeny = 0n;
    let roleAllow = 0n;
    for (const ow of overwrites) {
        if (!ow) continue;
        const owId = String(ow.id ?? "");
        if (owId && owId !== gId && (ow.type === 0 || ow.type === "role" || ow.type === undefined) && rolesSet.has(owId)) {
            roleDeny |= toBigInt(ow.deny);
            roleAllow |= toBigInt(ow.allow);
        }
    }
    perms &= ~roleDeny;
    perms |= roleAllow;

    const userOw = overwrites.find(
        ow => ow && String(ow.id ?? "") === myId && (ow.type === 1 || ow.type === "member" || ow.type === undefined),
    );
    if (userOw) {
        perms &= ~toBigInt(userOw.deny);
        perms |= toBigInt(userOw.allow);
    }

    return (perms & VIEW_CHANNEL) !== 0n ? Access.Visible : Access.Hidden;
}

function warnUnknownAccess(gId: string): void {
    if (unknownAccessGuilds.has(gId)) return;
    unknownAccessGuilds.add(gId);
    log.warn(`guild ${gId || "(none)"}: own roles, guild roles or owner not known yet, its channels stay as Discord sent them`);
}

function isVoiceChannel(type: unknown): boolean {
    return type === 2 || type === 13;
}

function isPrivateChannel(type: unknown): boolean {
    return type === 1 || type === 3;
}

function passesChannelFilter(ch: Record<string, any>, occupiedChannels?: Set<string>): boolean {
    if (!ch || isPrivateChannel(ch.type) || !Array.isArray(ch.permission_overwrites)) return false;
    const isVoice = isVoiceChannel(ch.type);
    if (!isVoice && (Number(ch.flags) & OBFUSCATED) && !settings.store.showNameless) return false;
    const filter = Number(settings.store.channelFilter) || ChannelFilter.All;
    if (filter === ChannelFilter.VoiceChannels) return isVoice;
    if (filter === ChannelFilter.VoiceChannelsWithUsers) {
        if (!isVoice) return false;
        const chId = String(ch.id ?? "");
        return occupiedChannels
            ? occupiedChannels.has(chId)
            : VoiceStateStore.getVoiceStatesForChannel(chId).length > 0;
    }
    return true;
}

function revealChannel(
    ch: Record<string, any>,
    guildId?: string,
    occupiedChannels?: Set<string>,
    guild?: Record<string, any>,
    selfId?: string,
): boolean {
    if (original(ch) || !passesChannelFilter(ch, occupiedChannels)) {
        return false;
    }

    const gId = String(guildId ?? guild?.id ?? ch.guild_id ?? "");
    const gObj = guild ?? (gId ? GuildStore.getGuild(gId) : undefined);

    const hasViewDeny = ch.permission_overwrites.some((ow: any) => ow && (toBigInt(ow.deny) & VIEW_CHANNEL) !== 0n);
    if (!hasViewDeny && gObj && !guildAccess(gObj, gId, getSelfId(selfId))?.everyoneLacksView) {
        return false;
    }

    switch (channelAccess(ch, gObj, selfId)) {
        case Access.Hidden:
            break;
        case Access.Unknown:
            warnUnknownAccess(gId);
            return false;
        case Access.Visible:
            return false;
    }

    // Your own permissions win over those of roles. The rest of the channel stays as it was, so it can be put back.
    const myId = getSelfId(selfId);
    if (ch.permission_overwrites.some((ow: any) => String(ow?.id ?? "") === myId)) return false;
    const locked = typeof ch.name !== "string" || /🔒|👁/u.test(ch.name);
    ch.permission_overwrites.push(
        { id: myId, type: 1, allow: VIEW_CHANNEL.toString(), deny: "0" },
        { id: locked ? MARK_SAME_NAME : MARK, type: 0, allow: "0", deny: "0" },
    );
    if (!locked) {
        const mode = Number(settings.store.showMode) || ShowMode.LockIcon;
        ch.name = mode === ShowMode.LockIcon
            ? `🔒-${ch.name}`
            : mode === ShowMode.EyeIconRight
                ? `${ch.name}-👁`
                : `${ch.name}-🔒`;
    }
    return true;
}

/** The channel as Discord sent it, if this plugin showed it. Phoenix keeps it marked from one day to the next. */
function original(ch: Record<string, any> | undefined): Record<string, any> | undefined {
    const overwrites: any[] = Array.isArray(ch?.permission_overwrites) ? ch.permission_overwrites : [];
    const mark = String(overwrites.at(-1)?.id ?? "");
    if (mark !== MARK && mark !== MARK_SAME_NAME) return undefined;
    return {
        ...ch,
        name: mark === MARK ? ch!.name.replace(/^🔒-|-🔒$|-👁$/u, "") : ch!.name,
        permission_overwrites: overwrites.slice(0, -2),
    };
}

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const waiting = new Set<string>();
let checking = false;

/** Phoenix gets only what changed since last time, so the channels it already had are checked here, a few at a time. */
function check(...guildIds: string[]): void {
    for (const id of guildIds) waiting.add(id);
    if (!checking) void checkWaiting();
}

async function checkWaiting(): Promise<void> {
    checking = true;
    await pause(5000);
    for (const id of waiting) {
        waiting.delete(id);
        const guild = GuildStore.getGuild(id);
        const access = guild && guildAccess(guild, id, getSelfId());
        if (!guild || !access) continue;
        const channelIds: string[] = access.everyoneLacksView
            ? guild.channel_ids ?? []
            : ChannelStore.getViewDeniedChannels(id, settings.store.showNameless);
        for (let i = 0; i < channelIds.length; i += 40) {
            const stale = staleChannels(guild, channelIds.slice(i, i + 40));
            for (let retries = 0; stale.length && retries < 20;) {
                try {
                    dispatchGatewayEvent("CHANNEL_UPDATE", stale[0]);
                    stale.shift();
                } catch {
                    retries++;
                    await pause(500);
                }
            }
            await pause(10);
        }
    }
    checking = false;
}

/** The channels that Phoenix shows or hides differently than this plugin would, as Discord sent them. */
function staleChannels(guild: Record<string, any>, channelIds: string[]): Record<string, any>[] {
    const stale: Record<string, any>[] = [];
    for (const id of channelIds) {
        const channel = ChannelStore.getChannel(id);
        if (!channel) continue;
        const marked = original(channel);
        const clean = marked ?? channel;
        const shown = revealChannel({ ...clean, permission_overwrites: [...clean.permission_overwrites ?? []] }, guild.id, undefined, guild);
        if (shown === !!marked) continue;
        if (clean.last_message_id === null) delete clean.last_message_id;
        stale.push(clean);
    }
    return stale;
}

function patchGuild(g: Record<string, any>, selfId?: string, mergedMembers?: any[]): boolean {
    recordGuildSelfRoles(g, selfId, mergedMembers);
    if (!Array.isArray(g?.channels)) return false;
    const occupied = new Set<string>();
    if (Array.isArray(g.voice_states)) {
        for (const vs of g.voice_states) {
            if (typeof vs?.channel_id === "string") occupied.add(vs.channel_id);
        }
    }
    let changed = false;
    for (const ch of g.channels) {
        if (revealChannel(ch, g.id, occupied, g, selfId)) changed = true;
    }
    return changed;
}

definePlugin({
    name: "ShowHiddenChannels",
    description: "Shows hidden channels. Discord heavily limited this functionality. More info in the plugin settings.",
    authors: [Devs.BigDuck, Devs.AverageReactEnjoyer, Devs.D3SOX, Devs.Ven, Devs.Nuckyz, Devs.Nickyux, Devs.Rini, EquicordDevs.Oggetto],
    isVencord: true,
    isModified: true,
    tags: ["Servers", "Utility"],
    settings,

    start() {
        check(...GuildStore.getGuilds().map(guild => guild.id));
    },

    stop() {
        waiting.clear();
        selfRolesByGuild.clear();
        unknownAccessGuilds.clear();
        cachedSelfId = "";
    },

    onBeforeRestRequest(request) {
        if (request.method !== "GET") return;
        const match = request.url.match(/\/channels\/(\d+)\/messages\b/);
        const hidden = match ? original(ChannelStore.getChannel(match[1])) : undefined;
        if (!hidden) return;
        switch (channelAccess(hidden)) {
            case Access.Hidden:
                return { cancel: true };
            case Access.Unknown:
                warnUnknownAccess(hidden.guild_id);
                return;
            case Access.Visible:
                return;
        }
    },

    gateway: {
        READY() {
            check(...GuildStore.getGuilds().map(guild => guild.id));
        },
        GUILD_DELETE(g: Record<string, any>) {
            const guildId = String(g?.id ?? "");
            if (!guildId) return;
            selfRolesByGuild.delete(guildId);
        },
        GUILD_MEMBER_UPDATE(m: Record<string, any>) {
            const gId = typeof m?.guild_id === "string" ? m.guild_id : "";
            const uid = String(m?.user?.id ?? m?.user_id ?? "");
            const myId = getSelfId();
            if (gId && myId && uid === myId && Array.isArray(m?.roles)) {
                selfRolesByGuild.set(gId, new Set(m.roles.map(String)));
                check(gId);
            }
        },
    },

    gatewayBefore: {
        READY(data: Record<string, any>) {
            if (typeof data?.user?.id === "string") cachedSelfId = data.user.id;
            if (!Array.isArray(data?.guilds)) return;
            const mergedMembers = Array.isArray(data.merged_members) ? data.merged_members : [];
            let changed = false;
            for (let i = 0; i < data.guilds.length; i++) {
                const g = data.guilds[i];
                const mm = Array.isArray(mergedMembers[i]) ? mergedMembers[i] : undefined;
                if (patchGuild(g, cachedSelfId || undefined, mm)) changed = true;
            }
            if (changed) return data;
        },
        GUILD_CREATE(g: Record<string, any>) {
            if (patchGuild(g, cachedSelfId || undefined)) return g;
        },
        CHANNEL_CREATE(ch: Record<string, any>) {
            if (revealChannel(ch, undefined, undefined, undefined, cachedSelfId || undefined)) return ch;
        },
        CHANNEL_UPDATE(ch: Record<string, any>) {
            if (revealChannel(ch, undefined, undefined, undefined, cachedSelfId || undefined)) return ch;
        },
    },
});
