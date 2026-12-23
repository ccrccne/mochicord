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
    users: Record<string, string>;
}

let data: UsrbgData | undefined;

function bannerUrl(userId: string): string | undefined {
    const etag = data && Object.hasOwn(data.users, userId) ? data.users[userId] : undefined;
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
        const body = await res.json();
        if (typeof body?.endpoint === "string" && body.endpoint.startsWith("https://") && body.users) data = body;
    },

    stop() {
        data = undefined;
    },
});
