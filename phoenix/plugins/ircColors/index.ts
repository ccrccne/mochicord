import { definePluginSettings } from "@api/Settings";
import { Devs } from "@utils/constants";
import { setNameColors } from "@utils/native";
import definePlugin, { OptionType } from "@utils/types";

const settings = definePluginSettings({
    lightness: {
        description: "Lightness, in %. Change if the colors are too light or too dark",
        type: OptionType.NUMBER,
        default: 70,
        min: 0,
        max: 100,
        onChange: () => paint(),
    },
    saturation: {
        description: "Saturation, in %. Change if the colors are too vibrant or dull",
        type: OptionType.NUMBER,
        default: 100,
        min: 0,
        max: 100,
        onChange: () => paint(),
    },
    seed: {
        description: "Changing this will shuffle everyone's username color to a new color",
        type: OptionType.STRING,
        default: "",
        onChange: () => paint(),
    },
    memberListColors: {
        description: "Replace role colors in the member list",
        type: OptionType.BOOLEAN,
        default: true,
        onChange: () => paint(),
    },
    applyColorOnlyToUsersWithoutColor: {
        description: "Apply colors only to users who don't have a predefined color",
        type: OptionType.BOOLEAN,
        default: false,
        onChange: () => paint(),
    },
    applyColorOnlyInDms: {
        displayName: "Apply Color Only In DMs",
        description: "Apply colors only in direct messages; do not apply colors in servers.",
        type: OptionType.BOOLEAN,
        default: false,
        onChange: () => paint(),
    },
});

function paint() {
    const { lightness, saturation, seed, applyColorOnlyInDms, applyColorOnlyToUsersWithoutColor, memberListColors } = settings.store;
    setNameColors?.("IrcColors", {
        everyone: { seed, saturation, lightness },
        inServers: !applyColorOnlyInDms,
        inMemberList: memberListColors,
        onlyUncolored: applyColorOnlyToUsersWithoutColor,
    });
}

definePlugin({
    name: "IrcColors",
    description: "Makes username colors in chat unique, like in IRC clients",
    tags: ["Appearance", "Customisation"],
    authors: [Devs.Grzesiek11, Devs.jamesbt365],
    isVencord: true,
    isModified: true,
    settings,

    start: paint,
    stop() {
        setNameColors?.("IrcColors", null);
    },
});
