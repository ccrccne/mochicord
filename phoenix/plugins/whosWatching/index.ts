import { UserStore } from "@api/Stores";
import { Devs, EquicordDevs } from "@utils/constants";
import { t } from "@utils/i18n";
import { userNames } from "@utils/places";
import definePlugin from "@utils/types";

const BUTTON = "whos-watching";

let streamKey: string | undefined;
let viewers: string[] = [];
let shown = false;

const names = () => viewers.map(id => userNames(id)[0] ?? t("Someone"));

function draw() {
    const { userArea } = equicord.ui;
    if (!streamKey) {
        if (shown) userArea.remove(BUTTON);
        shown = false;
        return;
    }
    const tooltip = viewers.length ? `${t("Watching")} (${viewers.length}): ${names().join(", ")}` : t("Nobody is watching your stream");
    const meta = { icon: "icons/Eye.svg", tooltip, active: viewers.length > 0 };
    if (shown) userArea.update(BUTTON, meta);
    else {
        userArea.add(BUTTON, {
            ...meta,
            onClick: () => equicord.ui.modals.alert(t("Who is watching"), viewers.length ? names().join("\n") : t("Nobody is watching your stream")),
        });
    }
    shown = true;
}

/** A stream's key ends in the id of who streams. */
function onStream(data: { stream_key?: string; viewer_ids?: string[]; }) {
    const me = UserStore.getCurrentUser()?.id;
    if (!me || !data.stream_key?.endsWith(`:${me}`)) return;
    streamKey = data.stream_key;
    if (Array.isArray(data.viewer_ids)) viewers = data.viewer_ids.map(String).filter(id => id !== me);
    draw();
}

function reset() {
    streamKey = undefined;
    viewers = [];
    draw();
}

definePlugin({
    name: "WhosWatching",
    description: "While you stream, an eye beside your name shows who is watching",
    tags: ["Activity"],
    authors: [EquicordDevs.Fres, Devs.thororen],

    gateway: {
        STREAM_CREATE: onStream,
        STREAM_UPDATE: onStream,
        STREAM_DELETE(data: { stream_key?: string; }) {
            if (data.stream_key === streamKey) reset();
        },
    },

    stop: reset,
});
