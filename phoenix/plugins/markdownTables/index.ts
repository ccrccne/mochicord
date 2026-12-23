import { EquicordDevs } from "@utils/constants";
import definePlugin from "@utils/types";

const CODE = /(```[\s\S]*?(?:```|$))/;
const RULE_CELL = /^:?-+:?$/;

const isRow = (line: string) => /(?<!\\)\|/.test(line) && !/^(?: {4,}|\t)/.test(line);

function cells(line: string): string[] {
    return line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, "|"));
}

/** What the cell shows, as a code block has no formatting. */
const plain = (cell: string) => cell
    .replace(/<a?:(\w+):\d+>/g, ":$1:")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/(\*\*|__|~~|\|\||`)(.+?)\1/g, "$2")
    .replace(/(?<![\w*])\*([^*]+)\*(?![\w*])/g, "$1");

/** Columns the text takes in a monospace font: wide characters and emojis take two. */
function columns(text: string): number {
    let count = 0;
    for (const char of text) {
        if (/\p{M}|\u200d|\ufe0f/u.test(char)) continue;
        count += /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|\p{Extended_Pictographic}/u.test(char) && !/[\d#*©®™]/.test(char) ? 2 : 1;
    }
    return count;
}

function drawTable(header: string[], rule: string[], rows: string[][]): string {
    const table = [header, ...rows].map(row => rule.map((_, column) => plain(row[column] ?? "")));
    const widths = rule.map((_, column) => Math.max(...table.map(row => columns(row[column]))));
    const lines = table.map(row => row.map((cell, column) => {
        const space = widths[column] - columns(cell);
        const right = rule[column].endsWith(":");
        const left = right ? rule[column].startsWith(":") ? Math.floor(space / 2) : space : 0;
        return " ".repeat(left) + cell + " ".repeat(space - left);
    }).join(" │ ").trimEnd());
    lines.splice(1, 0, widths.map(width => "─".repeat(width)).join("─┼─"));
    return "```\n" + lines.join("\n") + "\n```";
}

function drawTables(text: string): string {
    const lines = text.split("\n");
    const out: string[] = [];
    for (let i = 0; i < lines.length; i++) {
        const rule = i + 1 < lines.length && isRow(lines[i]) && isRow(lines[i + 1]) ? cells(lines[i + 1]) : [];
        const header = cells(lines[i]);
        if (rule.length < 2 || header.length < 2 || !rule.every(cell => RULE_CELL.test(cell))) {
            out.push(lines[i]);
            continue;
        }
        const rows: string[][] = [];
        let next = i + 2;
        while (next < lines.length && isRow(lines[next])) rows.push(cells(lines[next++]));
        if (!rows.length) {
            out.push(lines[i]);
            continue;
        }
        out.push(drawTable(header, rule, rows));
        i = next - 1;
    }
    return out.join("\n");
}

definePlugin({
    name: "MarkdownTables",
    description: "Render GitHub-style markdown tables in Discord messages.",
    tags: ["Chat", "Appearance"],
    authors: [EquicordDevs.yafyx],

    rewriteMessage(message) {
        if (typeof message.content !== "string" || !message.content.includes("|")) return;
        const content = message.content.split(CODE).map((part, index) => index % 2 ? part : drawTables(part)).join("");
        // A drawn table can be longer than what was sent, a message holds 4000 characters.
        if (content !== message.content && content.length <= 4000) return { ...message, content };
    },
});
