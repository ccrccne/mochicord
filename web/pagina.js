const EN = {
    "nav-dudas": "Questions", titulo: "Your plugins, in both Discords",
    bajada: "Mochicord works in regular Discord and in Phoenix. Switch between them with one click and your plugins come along.",
    elegir: "Discord", normal: "Regular Discord", "nav-descargar": "Download", descargar: "Download the beta",
    requisitos: "Mochicord 1.0.0 beta. Free, for Windows 10 and 11, with Discord already installed. It is 15 MB.",
    smartscreen: "If Windows says it protected your PC, that is because the app is new and has no paid signature: choose “More info” and “Run anyway”.",
    "t-propios": "Home-made", "b-propios": "Nine plugins created for Mochicord. Inside Discord, look for the slime next to their name.",
    "t-buscador": "Find a plugin", "b-buscador": "And see whether the Discord you use has it. The Phoenix version is new, so some may still fail.", buscar: "Name or what it does", donde: "Works in",
    todos: "Either one", mochi: "Made for Mochicord", mas: "Show more",
    "t-cambio": "Switching Discords", "b-cambio": "If your Nitro runs out one day and you go back to regular Discord, you don't have to turn everything on again.",
    paso1: "Open Mochicord and pick the planet of the Discord you want.", paso2: "The slime carries your plugins and their settings across.", paso3: "Close the window and use Discord as usual.",
    "alt-programa": "The Mochicord window: the slime jumps from the regular Discord planet to the Phoenix one.",
    "t-dudas": "Questions",
    p1: "What is Discord Phoenix?", r1: "It is Discord's new app, built from scratch. The usual mods don't work there, so Mochicord has a version for each. Your account needs access to Phoenix.",
    p2: "Can I get banned?", r2: "Mods are against Discord's terms of service, so there is a risk. Use it at your own responsibility.",
    p3: "Can I remove it?", r3: "Yes. The “Uninstall” button leaves both Discords as they were.",
    p6: "What if something breaks?", r6: "Open Mochicord and choose “Repair”. It puts its files back, fixes damaged settings and opens your Discord again.",
    p4: "Does it use the plugins I have in Vencord?", r4: "Yes. The first time, it copies your plugins and their settings, and your Vencord is kept safe.",
    p5: "Is it in my language?", r5: "The app is in English and Spanish, and so are the menus in Phoenix.",
    pie: "© 2026 ccrccne. The code is free, under the GPL-3.0 license. The name and artwork are all rights reserved. Not affiliated with Discord Inc.", codigo: "Source code", reportar: "Report a problem",
};
/** How each home-made plugin looks in use, with made-up people. */
const SAMPLES = {
    CallLog: ["Luna, 18:02 → 19:40", "Luna, 18:02 → 19:40"], ImageToGif: ["/imagenagif gatito.png", "/imagenagif kitten.png"],
    LastSeen: ["hace 2 h", "2 h ago"], LongestMessages: ["1.º: 3.812 caracteres", "1st: 3,812 characters"],
    NameHistory: ["luna → lunita → nubecita", "luna → lunita → nubecita"], PeopleSearch: ["«nub» encuentra a Nubecita", "“nub” finds Nubecita"],
    Rachas: ["⭐ 12", "⭐ 12"], VoiceLog: ["3 entraron, 1 salió", "3 joined, 1 left"], WordAlerts: ["¿alguien juega <mark>roblox</mark>?", "anyone up for <mark>roblox</mark>?"],
};
const $ = id => document.getElementById(id);
const ES = {};
for (const node of document.querySelectorAll("[data-t]")) ES[node.dataset.t] = node.textContent;
ES["alt-programa"] = $("programa").alt;

const stored = (() => { try { return localStorage.getItem("idioma"); } catch { return null; } })();
let en = stored ? stored === "en" : !/^es/i.test(navigator.language);
let plugins = [];
let limit = 24;
let place = "normal";
const plain = text => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const about = plugin => en ? plugin[1] : plugin[2] || plugin[1];

function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
}

function named(plugin, size) {
    const name = element("strong");
    if (plugin[3] & 4) {
        const badge = element("img");
        Object.assign(badge, { src: "insignia.png", width: size, height: size, alt: "" });
        name.append(badge);
    }
    name.append(plugin[0]);
    return name;
}

function drawCount() {
    if (!plugins.length) return;
    const count = plugins.filter(plugin => plugin[3] & (place === "normal" ? 1 : 2)).length;
    $("cuantos").textContent = en ? `${count} plugins to choose from` : `${count} plugins para elegir`;
}

function drawOurs() {
    $("propios").replaceChildren(...plugins.filter(plugin => plugin[3] & 4).map(plugin => {
        const row = element("li");
        const sample = element("em");
        sample.innerHTML = SAMPLES[plugin[0]]?.[en ? 1 : 0] ?? "";
        row.append(named(plugin, 30), element("span", about(plugin)), sample);
        return row;
    }));
}

function drawList() {
    const words = plain($("busca").value).split(/\s+/).filter(Boolean);
    const where = Number($("donde").value);
    const found = plugins.filter(plugin => (!where || plugin[3] & where) && words.every(word => plugin[4].includes(word)));
    $("hallados").textContent = found.length
        ? en ? `${found.length} plugin${found.length === 1 ? "" : "s"}` : `${found.length} plugin${found.length === 1 ? "" : "s"}`
        : en ? "No plugin matches. Try a shorter word or another Discord." : "Ningún plugin coincide. Prueba con una palabra más corta o con otro Discord.";
    $("lista").replaceChildren(...found.slice(0, limit).map(plugin => {
        const row = element("li");
        const marks = element("span", "", "en");
        if (plugin[3] & 1) marks.append(element("i", "Normal"));
        if (plugin[3] & 2) marks.append(element("i", "Phoenix", "f"));
        row.append(marks, named(plugin, 22), element("p", about(plugin)));
        return row;
    }));
    $("mas").hidden = found.length <= limit;
}

function drawLanguage() {
    const texts = en ? EN : ES;
    document.documentElement.lang = en ? "en" : "es";
    for (const node of document.querySelectorAll("[data-t]")) node.textContent = texts[node.dataset.t];
    $("programa").alt = texts["alt-programa"];
    $("programa").src = en ? "programa-en.webp" : "programa-es.webp";
    $("programa-quieto").srcset = en ? "programa-en.png" : "programa-es.png";
    $("idioma").textContent = en ? "Español" : "English";
    $("idioma").lang = en ? "es" : "en";
    drawCount();
    drawOurs();
    if (plugins.length) drawList();
}

// The slime
const still = matchMedia("(prefers-reduced-motion: reduce)");
const PLACES = { normal: 0, phoenix: 1 };
const CURVE = [[190, 244], [380, 130], [820, 130], [1010, 244]];
const COLORS = ["#ffd08a", "#a9b4ff", "#ff9aa8", "#d9ccff"];
let at = 0;
let frame = 0;

function pose(t, wide = 1, tall = 1, lean = 0) {
    const u = 1 - t;
    const [x, y] = [0, 1].map(axis => u ** 3 * CURVE[0][axis] + 3 * u * u * t * CURVE[1][axis] + 3 * u * t * t * CURVE[2][axis] + t ** 3 * CURVE[3][axis]);
    $("slime").setAttribute("transform", `translate(${x} ${y})`);
    $("cara").setAttribute("transform", `rotate(${lean} 0 -70) scale(${wide} ${tall})`);
    at = t;
}

function hop(to) {
    cancelAnimationFrame(frame);
    const from = at;
    const orbit = $("orbita");
    if (still.matches || from === to) return pose(to);
    const start = performance.now();
    const side = Math.sign(to - from);
    const step = now => {
        const ms = now - start;
        if (ms < 220) { // crouch
            const k = Math.sin(ms / 220 * Math.PI / 2);
            pose(from, 1 + .2 * k, 1 - .26 * k);
        } else if (ms < 1320) { // fly
            const k = (ms - 220) / 1100;
            const eased = k < .5 ? 2 * k * k : 1 - (2 - 2 * k) ** 2 / 2;
            const speed = Math.sin(k * Math.PI);
            pose(from + (to - from) * eased, 1 - .1 * speed + .05 * Math.sin(k * 25), 1 + .14 * speed - .05 * Math.sin(k * 25), side * 16 * Math.cos(k * Math.PI) * speed + side * 6 * speed);
            orbit.setAttribute("opacity", speed);
            orbit.setAttribute("transform", `translate(0 -70) rotate(${k * 260 * side}) scale(${.5 + .5 * speed})`);
        } else if (ms < 2300) { // land
            const s = (ms - 1320) / 1000;
            const bounce = Math.cos(s * 19) * Math.exp(-s * 5);
            pose(to, 1 + .24 * bounce, 1 - .3 * bounce);
            orbit.setAttribute("opacity", 0);
        } else return pose(to);
        frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
}

function choose(next) {
    place = next;
    for (const button of document.querySelectorAll(".elegir button")) button.setAttribute("aria-pressed", button.dataset.ir === next);
    drawCount();
    hop(PLACES[next]);
}

const star = (x, y, size, color) => {
    const node = document.createElementNS("http://www.w3.org/2000/svg", "use");
    node.setAttribute("href", "#destello");
    node.setAttribute("transform", `translate(${x} ${y}) scale(${size})`);
    if (color) node.setAttribute("fill", color);
    return node;
};
const chance = seed => { const x = Math.sin(seed * 127.1) * 43758.5453; return x - Math.floor(x); };
for (let i = 1; i < 90; i++) {
    const [x, y] = [chance(i) * 1320 - 60, chance(i + 300) * 590];
    if (x > 380 && x < 820 && y > 190) continue; // Keep the text clear
    $("estrellas").append(star(x, y, i % 8 ? .14 + i % 3 * .09 : .9));
}
for (let i = 0; i < 10; i++) $("orbita").append(star(Math.cos(i * .628) * 104, Math.sin(i * .628) * 100, 1 + i % 3 * .3, COLORS[i % 4]));

for (const node of document.querySelectorAll("[data-ir]")) node.addEventListener("click", () => choose(node.dataset.ir));
$("idioma").addEventListener("click", () => {
    en = !en;
    try { localStorage.setItem("idioma", en ? "en" : "es"); } catch { }
    drawLanguage();
});
$("busca").addEventListener("input", () => { limit = 24; drawList(); });
$("donde").addEventListener("change", () => { limit = 24; drawList(); });
$("mas").addEventListener("click", () => {
    const next = limit;
    limit += 48;
    drawList();
    const row = $("lista").children[next];
    if (row) { row.tabIndex = -1; row.focus({ preventScroll: true }); }
});

drawLanguage();
fetch("plugins.json").then(reply => reply.json()).then(list => {
    plugins = list.map(plugin => [...plugin, plain(plugin.slice(0, 3).join(" "))]);
    drawLanguage();
}).catch(() => {
    $("hallados").textContent = en ? "The list did not load. Reload the page to try again." : "La lista no cargó. Recarga la página para intentarlo otra vez.";
});
setTimeout(() => { if (place === "normal" && at === 0 && scrollY < 200) choose("phoenix"); }, 1400);
