// Writes plugins.json for the site: every plugin, what it does in English and Spanish, and where it works.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = path => readFileSync(join(root, path), "utf8");
const spanish = new Map(read("phoenix/crates/equicord-loader/src/i18n/es.tsv").split(/\r?\n/).filter(Boolean).map(line => line.split("\t")));
const text = raw => new Function(`return ${raw}`)();
const field = (code, name) => {
    const found = new RegExp(`\\b${name}:\\s*("(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*'|\`[^\`$]*\`)`).exec(code);
    return found && text(found[1]);
};

function collect(folder) {
    const found = new Map();
    for (const dir of readdirSync(join(root, folder), { withFileTypes: true })) {
        if (dir.name.startsWith("_") || dir.name === "shared" || dir.name === "node_modules") continue;
        if (/\.(web|browser|vesktop|equibop|dev)(\.tsx?)?$/.test(dir.name)) continue; // Not in Discord's own app
        const path = dir.isDirectory()
            ? ["index.ts", "index.tsx"].map(file => `${folder}/${dir.name}/${file}`).find(file => existsSync(join(root, file)))
            : /\.tsx?$/.test(dir.name) ? `${folder}/${dir.name}` : undefined;
        if (!path) continue;
        const code = read(path);
        const start = code.lastIndexOf("definePlugin({");
        if (start < 0) continue;
        const body = code.slice(start);
        const name = field(body, "name");
        if (!name || /\bhidden: true/.test(body)) continue;
        found.set(name, { name, about: field(body, "description") ?? "", ours: /ccrccne|1425095870399123662n/.test(body), normalOnly: /\bnormalOnly: true/.test(body) });
    }
    return found;
}

const phoenix = collect("phoenix/plugins");
const normal = new Map([...collect("normal/src/plugins"), ...collect("normal/src/equicordplugins")]);
phoenix.set("Translate+", { ...phoenix.get("TranslatePlus"), name: "Translate+" }); // Its Phoenix name has no plus sign
phoenix.delete("TranslatePlus");
phoenix.set("EquicordToolbox", { name: "EquicordToolbox", about: "" }); // Built into the Phoenix loader
const more = {
    DisableDeepLinks: "Evita que Discord te obligue a abrir los enlaces en su aplicación.",
    ElementHighlighter: "Resalta e inspecciona elementos de la pantalla con facilidad.",
    EquicordToolbox: "Añade un botón junto a la bandeja de entrada con accesos rápidos.",
    FlattenCopyServerInfo: "Devuelve las opciones de copiar datos del servidor al menú principal.",
    FolderNotificationSettings: "Permite cambiar a la vez las notificaciones de todos los servidores de una carpeta.",
    ScreenRecorder: "Permite grabar tu pantalla y subir la grabación al canal.",
};
const skip = /API$|^(Settings|MochiHola|PhoenixSign|SupportHelper|EquicordHelper|ContributorBadges|UserpluginInstaller|WebpackTarball)$/;
const list = [...new Set([...phoenix.keys(), ...normal.keys()])]
    .filter(name => !skip.test(name))
    .sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" }))
    .map(name => {
        const [p, n] = [phoenix.get(name), normal.get(name)];
        const en = (p?.about || n?.about).trim();
        return [name, en, spanish.get(p?.about) ?? spanish.get(en) ?? more[name] ?? "", (n || p?.normalOnly ? 1 : 0) + (p && !p.normalOnly ? 2 : 0) + (p?.ours || n?.ours ? 4 : 0)];
    });

writeFileSync(join(root, "web/plugins.json"), JSON.stringify(list));
const count = test => list.filter(test).length;
console.log({
    total: list.length, normal: count(p => p[3] & 1), phoenix: count(p => p[3] & 2), both: count(p => (p[3] & 3) === 3),
    ours: list.filter(p => p[3] & 4).map(p => p[0]).join(), noSpanish: list.filter(p => !p[2]).map(p => p[0]).join(), noText: list.filter(p => !p[1]).map(p => p[0]).join(),
});
