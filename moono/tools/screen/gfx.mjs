/*
 * The Move's display on a Mac: a 128x64 1-bit framebuffer with the same drawing calls the
 * Schwung host gives a module (print, fill_rect, draw_rect, draw_line, set_pixel, text_width,
 * set_font, clear_screen), the same bitmap-font rules (src/host/js_display.c: a horizontal strip,
 * cell = width / chars, each glyph trimmed to its inked columns, 1 px spacing), and PNG output.
 * Fonts come from the Move (build/fonts, copied by tools/screen/fetch_fonts.sh).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { inflateSync, deflateSync } from "node:zlib";
import { basename, join } from "node:path";

export const W = 128, H = 64;

/* ---- PNG in (8-bit RGBA or RGB, non-interlaced) and out ---------------------------------- */
function readPng(path) {
    const b = readFileSync(path);
    let pos = 8, w = 0, h = 0, ct = 0;
    const idat = [];
    while (pos < b.length) {
        const len = b.readUInt32BE(pos), type = b.toString("ascii", pos + 4, pos + 8);
        const data = b.subarray(pos + 8, pos + 8 + len);
        if (type === "IHDR") { w = data.readUInt32BE(0); h = data.readUInt32BE(4); ct = data[9]; if (data[8] !== 8 || data[12]) throw new Error(path + ": unsupported PNG"); }
        else if (type === "IDAT") idat.push(data);
        else if (type === "IEND") break;
        pos += 12 + len;
    }
    const bpp = ct === 6 ? 4 : ct === 2 ? 3 : ct === 4 ? 2 : 1, stride = w * bpp;
    const raw = inflateSync(Buffer.concat(idat)), out = Buffer.alloc(h * stride);
    for (let y = 0; y < h; y++) {
        const f = raw[y * (stride + 1)], src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
        for (let x = 0; x < stride; x++) {
            const a = x >= bpp ? out[y * stride + x - bpp] : 0, up = y ? out[(y - 1) * stride + x] : 0;
            const c = x >= bpp && y ? out[(y - 1) * stride + x - bpp] : 0;
            let v = src[x];
            if (f === 1) v += a; else if (f === 2) v += up; else if (f === 3) v += (a + up) >> 1;
            else if (f === 4) { const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
            out[y * stride + x] = v & 255;
        }
    }
    /* alpha (or, without one, luminance) > 0 is ink */
    const ink = (x, y) => { const i = y * stride + x * bpp; return bpp === 4 ? out[i + 3] > 0 : bpp === 2 ? out[i + 1] > 0 : out[i] > 0; };
    return { w, h, ink };
}

function crc32(buf) {
    let c, crc = 0xffffffff;
    for (let n = 0; n < buf.length; n++) {
        c = (crc ^ buf[n]) & 255;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        crc = (crc >>> 8) ^ c;
    }
    return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
}

/* ---- fonts --------------------------------------------------------------------------------- */
const fontCache = new Map();
function loadFont(dir, path) {
    const file = join(dir, basename(path));
    if (fontCache.has(file)) return fontCache.get(file);
    const img = readPng(file);
    const chars = [...readFileSync(file + ".dat", "utf8").replace(/\n$/, "")];
    const cw = Math.floor(img.w / chars.length), glyphs = new Map();
    chars.forEach((ch, i) => {
        const cp = ch.codePointAt(0);
        if (cp >= 256) return;
        let x0 = -1, x1 = -1;
        for (let x = 0; x < cw; x++) for (let y = 0; y < img.h; y++) if (img.ink(i * cw + x, y)) { if (x0 < 0) x0 = x; x1 = x; break; }
        if (x0 < 0) { glyphs.set(cp, { w: cw, px: [] }); return; }
        const px = [];
        for (let y = 0; y < img.h; y++) for (let x = x0; x <= x1; x++) if (img.ink(i * cw + x, y)) px.push([x - x0, y]);
        glyphs.set(cp, { w: x1 - x0 + 1, px });
    });
    const f = { glyphs, h: img.h };
    fontCache.set(file, f);
    return f;
}

/* ---- the display ------------------------------------------------------------------------- */
export function createDisplay(fontDir) {
    const fb = new Uint8Array(W * H);
    const DEFAULT = "/data/UserData/schwung/host/font.png";
    let font = loadFont(fontDir, DEFAULT);
    const set_pixel = (x, y, c) => { x |= 0; y |= 0; if (x >= 0 && x < W && y >= 0 && y < H) fb[y * W + x] = c ? 1 : 0; };
    const g = {
        clear_screen: () => fb.fill(0),
        set_pixel,
        fill_rect: (x, y, w, h, c) => { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) set_pixel(x + i, y + j, c); },
        draw_rect: (x, y, w, h, c) => {
            for (let i = 0; i < w; i++) { set_pixel(x + i, y, c); set_pixel(x + i, y + h - 1, c); }
            for (let j = 0; j < h; j++) { set_pixel(x, y + j, c); set_pixel(x + w - 1, y + j, c); }
        },
        draw_line: (x0, y0, x1, y1, c) => {
            const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
            let err = dx + dy;
            for (;;) { set_pixel(x0, y0, c); if (x0 === x1 && y0 === y1) break; const e2 = 2 * err; if (e2 >= dy) { err += dy; x0 += sx; } if (e2 <= dx) { err += dx; y0 += sy; } }
        },
        set_font: (path) => { font = loadFont(fontDir, path || DEFAULT); },
        text_width: (s) => { let w = 0; for (const ch of String(s)) { const gl = font.glyphs.get(ch.codePointAt(0)); w += gl ? gl.w + 1 : 1; } return w; },
        print: (x, y, s, c = 1) => {
            let cx = x;
            for (const ch of String(s)) {
                const gl = font.glyphs.get(ch.codePointAt(0));
                if (!gl) { cx += 1; continue; }
                for (const [px, py] of gl.px) set_pixel(cx + px, y + py, c);
                cx += gl.w + 1;
            }
        },
        /* for tests and pictures */
        pixels: fb,
        savePng(path, scale = 4) {
            const w = W * scale, h = H * scale, rows = [];
            for (let y = 0; y < h; y++) {
                const row = Buffer.alloc(1 + w * 3);
                for (let x = 0; x < w; x++) {
                    const on = fb[Math.floor(y / scale) * W + Math.floor(x / scale)];
                    row[1 + x * 3] = on ? 235 : 18; row[2 + x * 3] = on ? 235 : 20; row[3 + x * 3] = on ? 240 : 26;
                }
                rows.push(row);
            }
            const ihdr = Buffer.alloc(13);
            ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
            writeFileSync(path, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
                chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]));
        },
    };
    return g;
}
