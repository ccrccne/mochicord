// Lista los plugins que existen en los dos Discord y los ajustes que significan lo mismo en ambos.
// Uso: node programa/plugins.mjs salida.json   (después de compilar los plugins de Phoenix)
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "fs";
import { createRequire } from "module";
import { join } from "path";
import { runInNewContext } from "vm";

const root = join(import.meta.dirname, "..");
const ts = createRequire(join(root, "normal/package.json"))("typescript");
const SIMPLE = new Set(["string", "number", "boolean", "slider", "select"]);

function phoenixPlugin(file) {
    let found;
    const noop = () => noop;
    const deep = new Proxy(noop, { get: (_, key) => key === Symbol.iterator ? () => [][Symbol.iterator]() : typeof key === "symbol" || key === "then" ? undefined : deep, apply: () => deep });
    const stub = new Proxy({
        OptionType: { STRING: "string", NUMBER: "number", BIGINT: "bigint", BOOLEAN: "boolean", SELECT: "select", SLIDER: "slider", CUSTOM: "custom", COMPONENT: "component" },
        definePlugin: plugin => found = plugin,
        definePluginSettings: def => {
            const settings = { def, store: {}, plain: {}, pluginName: "", withPrivateSettings: () => settings };
            return settings;
        },
    }, { get: (target, key) => key in target ? target[key] : deep });
    runInNewContext(readFileSync(file, "utf8"), {
        equicord: stub, console: deep, setTimeout: noop, setInterval: noop, clearTimeout: noop, clearInterval: noop, fetch: noop,
        URL, URLSearchParams, TextEncoder, TextDecoder, atob, btoa,
    });
    const settings = {};
    for (const [key, option] of Object.entries(found.settings?.def ?? {})) {
        if (!SIMPLE.has(option.type)) continue;
        settings[key] = option.type === "select" ? { type: "select", values: option.options.map(o => o.value) } : { type: option.type };
    }
    return { name: found.name, required: !!found.required, enabled: !!found.enabledByDefault, settings };
}

function sources(path) {
    if (statSync(path).isFile()) return [path];
    return readdirSync(path).flatMap(name => {
        const child = join(path, name);
        return statSync(child).isDirectory() ? sources(child) : /\.tsx?$/.test(name) && !name.startsWith("native") ? [child] : [];
    });
}

const property = (object, name) => object.properties.find(p => ts.isPropertyAssignment(p) && p.name.text === name)?.initializer;

function literal(node) {
    if (!node) return undefined;
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isNumericLiteral(node)) return Number(node.text);
    if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
    if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
    return undefined;
}

const unwrap = node => node && (ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) ? unwrap(node.expression) : node;

function normalPlugin(path) {
    const plugin = { name: undefined, required: false, enabled: false, settings: {} };
    for (const file of sources(path)) {
        const walk = node => {
            if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.arguments[0]) {
                const argument = unwrap(node.arguments[0]);
                if (ts.isObjectLiteralExpression(argument) && node.expression.text === "definePlugin") {
                    plugin.name = literal(property(argument, "name")) ?? plugin.name;
                    plugin.required = literal(property(argument, "required")) === true;
                    plugin.enabled = literal(property(argument, "enabledByDefault")) === true;
                }
                if (ts.isObjectLiteralExpression(argument) && node.expression.text === "definePluginSettings") {
                    for (const entry of argument.properties) {
                        const option = ts.isPropertyAssignment(entry) && unwrap(entry.initializer);
                        if (!option || !ts.isObjectLiteralExpression(option)) continue;
                        const type = property(option, "type")?.getText().match(/^OptionType\.(\w+)$/)?.[1].toLowerCase();
                        if (!SIMPLE.has(type)) continue;
                        if (type !== "select") { plugin.settings[entry.name.text] = { type }; continue; }
                        const options = unwrap(property(option, "options"));
                        if (!options || !ts.isArrayLiteralExpression(options)) continue;
                        const values = options.elements.map(e => ts.isObjectLiteralExpression(unwrap(e)) ? literal(property(unwrap(e), "value")) : undefined);
                        if (!values.includes(undefined)) plugin.settings[entry.name.text] = { type, values };
                    }
                }
            }
            ts.forEachChild(node, walk);
        };
        walk(ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true));
    }
    return plugin;
}

const normal = new Map();
for (const dir of ["plugins", "equicordplugins"]) {
    const base = join(root, "normal/src", dir);
    for (const name of readdirSync(base)) {
        if (/^[_.]/.test(name) || /\.(web|dev)$/.test(name) || !existsSync(join(base, name))) continue;
        const plugin = normalPlugin(join(base, name));
        if (plugin.name) normal.set(plugin.name, plugin);
    }
}

const bundles = join(root, "phoenix/dist/plugins");
const shared = {};
let settings = 0;
for (const file of readdirSync(bundles).filter(name => name.endsWith(".js")).sort()) {
    const phoenix = phoenixPlugin(join(bundles, file));
    const other = normal.get(phoenix.name);
    if (!other || phoenix.required || other.required) continue;
    const keys = {};
    for (const [key, option] of Object.entries(phoenix.settings)) {
        const twin = other.settings[key];
        const number = type => type === "slider" ? "number" : type;
        if (!twin || number(twin.type) !== number(option.type)) continue;
        if (option.values) {
            const values = option.values.filter(value => twin.values.includes(value));
            if (!values.length) continue;
            keys[key] = values;
        } else keys[key] = number(option.type);
        settings++;
    }
    shared[phoenix.name] = { normal: other.enabled, phoenix: phoenix.enabled, ajustes: keys };
}
if (Object.keys(shared).length < 100) throw new Error("Muy pocos plugins en común: algo cambió en el código");
writeFileSync(process.argv[2], JSON.stringify(shared));
console.log(`Discord normal: ${normal.size} plugins. En común: ${Object.keys(shared).length} plugins y ${settings} ajustes`);
