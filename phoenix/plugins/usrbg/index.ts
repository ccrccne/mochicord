import { definePluginSettings } from "@api/Settings";
import { UserProfileStore } from "@api/Stores";
import { Devs } from "@utils/constants";
import definePlugin, { OptionType } from "@utils/types";

const settings = definePluginSettings({
    nitroFirst: {
        description: "Banner to use if both Nitro and USRBG banners are present",
        type: OptionType.SELECT,
        options: [
            { label: "Nitro banner", value: true, default: true },
            { label: "USRBG banner", value: false },
        ],
    },
});

const API_URL = "https://usrbg.is-hardly.online/users";

interface UsrbgData {
    endpoint: string;
    bucket: string;
    prefix: string;
}

let data: UsrbgData | undefined;
// The list has every USRBG user, several megabytes, so it stays text and only who is looked at is read from it.
let users = "";
const etags = new Map<string, string | undefined>();

function readList(text: string) {
    const at = text.indexOf('"users":{');
    if (at < 0) return;
    const body = JSON.parse(`${text.slice(0, at)}"users":{}}`);
    if (typeof body.endpoint !== "string" || !body.endpoint.startsWith("https://")) return;
    users = text;
    data = body;
}

function etagOf(userId: string): string | undefined {
    if (!etags.has(userId)) {
        const key = `"${userId}":"`;
        const at = users.indexOf(key);
        const from = at + key.length;
        etags.set(userId, at < 0 ? undefined : users.slice(from, users.indexOf('"', from)));
    }
    return etags.get(userId);
}

function bannerUrl(userId: string): string | undefined {
    const etag = data && etagOf(userId);
    return data && etag ? `${data.endpoint}/${data.bucket}/${data.prefix}${userId}?${etag}` : undefined;
}

definePlugin({
    name: "USRBG",
    description: "Displays user banners from USRBG, allowing anyone to get a banner without Nitro",
    tags: ["Appearance", "Customisation"],
    authors: [Devs.AutumnVN, Devs.katlyn, Devs.pylix, Devs.TheKodeToad],
    isVencord: true,
    settings,

    renderProfileSection: {
        priority: 100,
        render({ userId }) {
            const src = bannerUrl(userId);
            if (!src) return null;
            if (settings.store.nitroFirst && UserProfileStore.getUserProfile(userId)?.banner) return null;
            return { type: "image", src, height: 100, radius: 8 };
        },
    },

    async start() {
        const res = await fetch(API_URL);
        if (!res.ok) return;
        readList(await res.text());
    },

    stop() {
        data = undefined;
        users = "";
        etags.clear();
    },
});
