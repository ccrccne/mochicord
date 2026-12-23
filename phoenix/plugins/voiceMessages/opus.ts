/*
 * Mochicord
 * Copyright (c) 2026 ccrccne
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/** Opus counts its samples at this rate, whatever the recording used. */
const RATE = 48_000;
const MAX_BARS = 256;

/** How long an Ogg Opus recording lasts and how loud each part is, or nothing when it is another format. */
export function readOpus(bytes: Uint8Array): { duration: number; waveform: string; } | undefined {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const text = (at: number, length: number) => String.fromCharCode(...bytes.subarray(at, at + length));
    let skip: number | undefined;
    let samples = 0;
    const sizes: number[] = [];
    for (let at = 0; at + 27 <= bytes.length && text(at, 4) === "OggS";) {
        const segments = bytes[at + 26];
        const table = bytes.subarray(at + 27, at + 27 + segments);
        const data = at + 27 + segments;
        if (skip === undefined) {
            if (text(data, 8) !== "OpusHead" || data + 12 > bytes.length) return undefined;
            skip = view.getUint16(data + 10, true);
        } else if (view.getUint32(at + 6, true) !== 0xffffffff) {
            samples = Math.max(samples, view.getUint32(at + 6, true) + view.getUint32(at + 10, true) * 2 ** 32);
        }
        let packet = 0;
        for (const size of table) {
            packet += size;
            if (size === 255) continue;
            // The first two packets are the header and the tags.
            sizes.push(packet);
            packet = 0;
        }
        at = data + table.reduce((sum, size) => sum + size, 0);
    }
    const duration = (samples - (skip ?? 0)) / RATE;
    if (skip === undefined || duration <= 0) return undefined;
    // Louder sound takes more room in Opus, so the size of the packets draws the wave.
    const packets = sizes.slice(2);
    const count = Math.max(1, Math.min(MAX_BARS, packets.length, Math.ceil(duration * 10)));
    const bars = Array.from({ length: count }, (_, i) => {
        const part = packets.slice(Math.floor(i * packets.length / count), Math.floor((i + 1) * packets.length / count));
        return part.reduce((sum, size) => sum + size, 0) / (part.length || 1);
    });
    const low = Math.min(...bars);
    const high = Math.max(...bars);
    const wave = bars.map(bar => high > low ? Math.round(20 + 235 * (bar - low) / (high - low)) : 128);
    return { duration, waveform: btoa(String.fromCharCode(...wave)) };
}
