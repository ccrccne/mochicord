import { definePluginSettings } from "@api/Settings";
import { Devs } from "@utils/constants";
import { openExternal, showToast } from "@utils/native";
import definePlugin, { OptionType } from "@utils/types";

const settings = definePluginSettings({
    spotify: {
        type: OptionType.BOOLEAN,
        default: true,
        description: "Open Spotify links in the Spotify app",
    },
    steam: {
        type: OptionType.BOOLEAN,
        default: true,
        description: "Open Steam links in the Steam app",
    },
    epic: { type: OptionType.BOOLEAN, default: true, description: "Open Epic Games links in the Epic Games Launcher" },
    tidal: { type: OptionType.BOOLEAN, default: true, description: "Open Tidal links in the Tidal app" },
    itunes: { displayName: "iTunes", type: OptionType.BOOLEAN, default: true, description: "Open Apple Music links in the iTunes app" },
    vrcx: { type: OptionType.BOOLEAN, default: true, description: "Open VRChat links in the VRCX app" },
    telegram: { type: OptionType.BOOLEAN, default: true, description: "Open Telegram links in the Telegram app" },
});

type App = keyof typeof settings.store;

const RULES: [app: App, match: RegExp, replace: (...parts: string[]) => string][] = [
    ["spotify", /^https:\/\/open\.spotify\.com\/(?:intl-[a-z]{2}\/)?(track|album|artist|playlist|user|episode|prerelease)\/([^/?#]+).*$/, (_, type, id) => `spotify://${type}/${id}`],
    ["steam", /^https:\/\/(?:steamcommunity\.com|(?:help|store)\.steampowered\.com)\/.+$/, link => `steam://openurl/${link}`],
    ["epic", /^https:\/\/store\.epicgames\.com\/(.+)$/, (_, id) => `com.epicgames.launcher://store/${id}`],
    ["tidal", /^https:\/\/(?:listen\.)?tidal\.com\/(?:browse\/)?(track|album|artist|playlist|user|video|mix)\/([a-f0-9-]+).*/, (_, type, id) => `tidal://${type}/${id}`],
    ["itunes", /^https:\/\/(?:geo\.)?music\.apple\.com\/(?:[a-z]{2}\/)?(album|artist|playlist|song|curator)\/([^/?#]+)(?:\/([^/?#]+))?.*$/, (_, type, name, id) => `itunes://music.apple.com/us/${type}/${name}${id ? `/${id}` : ""}`],
    ["vrcx", /^https:\/\/vrchat\.com\/home\/(user|avatar|world|group)\/([^/?#]+).*$/, (_, type, id) => `vrcx://${type}/${id}`],
    ["telegram", /^https:\/\/t\.me\/([a-zA-Z0-9_]+)$/, (_, name) => `tg://resolve?domain=${name}`],
];

function appLink(url: string): string | undefined {
    for (const [app, match, replace] of RULES) {
        if (settings.store[app] && match.test(url)) return url.replace(match, replace);
    }
}

definePlugin({
    name: "OpenInApp",
    description: "Open links in their respective apps instead of your browser",
    tags: ["Utility"],
    authors: [Devs.Ven, Devs.surgedevs],
    isVencord: true,
    isModified: true,
    settings,

    gatewayBefore: {
        "equicord:open-url"({ url }: { url: string; }) {
            const link = appLink(url);
            if (!link || !openExternal) return;
            openExternal(link);
            showToast?.("Opened link in native app", "success");
            return false;
        },
    },
});
