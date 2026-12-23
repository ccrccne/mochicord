export interface MessageExpression {
    kind: "emojis" | "stickers";
    id: string;
    name: string;
    animated: boolean;
    /** Lottie stickers, which are not a picture. */
    lottie: boolean;
    url: string;
}

const STICKER_EXTENSIONS: Record<number, string> = { 1: "png", 2: "png", 3: "json", 4: "gif" };

export function stickerUrl(id: string, formatType: number): string {
    return `https://media.discordapp.net/stickers/${id}.${STICKER_EXTENSIONS[formatType] ?? "png"}?size=512&lossless=true&animated=true`;
}

export function emojiUrl(id: string): string {
    return `https://cdn.discordapp.com/emojis/${id}.webp?size=128&lossless=true&animated=true`;
}

export function emojiMarkdown({ id, name, animated }: { id: string; name: string; animated?: boolean; }): string {
    return `<${animated ? "a" : ""}:${name.replace(/~\d+$/, "")}:${id}>`;
}

/** The custom emojis and stickers of a message, its forwarded part and its reactions, each once. */
export function messageExpressions(message: Record<string, any> | undefined, most = 15): MessageExpression[] {
    const found = new Map<string, MessageExpression>();
    const addEmoji = (id: string, name: string, animated: boolean) =>
        found.has(id) || found.set(id, { kind: "emojis", id, name, animated, lottie: false, url: emojiUrl(id) });

    for (const part of [message, message?.message_snapshots?.[0]?.message]) {
        if (!part) continue;
        for (const [, animated, name, id] of String(part.content ?? "").matchAll(/<(a?):(\w+):(\d{17,20})>/g)) addEmoji(id, name, !!animated);
        for (const sticker of part.sticker_items ?? []) {
            const id = String(sticker.id), format = Number(sticker.format_type ?? 1);
            found.set(id, { kind: "stickers", id, name: sticker.name || id, animated: format !== 1, lottie: format === 3, url: stickerUrl(id, format) });
        }
    }
    for (const { emoji } of message?.reactions ?? []) if (emoji?.id) addEmoji(String(emoji.id), emoji.name || String(emoji.id), !!emoji.animated);
    return [...found.values()].slice(0, most);
}
