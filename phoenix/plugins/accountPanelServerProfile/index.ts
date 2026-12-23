import { definePluginSettings } from "@api/Settings";
import { ChannelStore, SelectedChannelStore, UserStore } from "@api/Stores";
import { Devs } from "@utils/constants";
import { openProfile } from "@utils/native";
import definePlugin, { OptionType } from "@utils/types";

const settings = definePluginSettings({
    prioritizeServerProfile: {
        type: OptionType.BOOLEAN,
        description: "Prioritize Server Profile when left clicking your account panel",
        default: false,
    },
});

definePlugin({
    name: "AccountPanelServerProfile",
    description: "Right click your account panel in the bottom left to view your profile in the current server",
    tags: ["Appearance", "Servers"],
    authors: [Devs.Nuckyz, Devs.relitrix],
    isVencord: true,
    settings,

    contextMenus: {
        account(children) {
            const { prioritizeServerProfile } = settings.store;
            const channelId = SelectedChannelStore.getChannelId();
            const guildId: string | undefined = channelId ? ChannelStore.getChannel(channelId)?.guild_id : undefined;
            children.push([
                {
                    id: "vc-ap-view-alternate-popout",
                    label: prioritizeServerProfile ? "View Account Profile" : "View Server Profile",
                    disabled: guildId == null,
                    onClick() {
                        const me = UserStore.getCurrentUser();
                        if (me?.id) openProfile?.(me.id, settings.store.prioritizeServerProfile ? null : guildId);
                    },
                },
                {
                    id: "vc-ap-prioritize-server-profile",
                    label: "Prioritize Server Profile",
                    checked: prioritizeServerProfile,
                    onClick: () => settings.store.prioritizeServerProfile = !prioritizeServerProfile,
                },
            ]);
        },
    },
});
