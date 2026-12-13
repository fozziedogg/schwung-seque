/* The Move's screen as it is now, from the shim's live mirror (/dev/shm/schwung-display-live:
 * 8 bands of 128 columns, one byte = 8 rows, low bit on top). Usage: node tools/screen/grab.mjs out.png */
import { execFileSync } from "node:child_process";
import { createDisplay, W } from "./gfx.mjs";
const host = process.env.MOVE_HOST || "ableton@move.local";
const raw = execFileSync("ssh", ["-o", "BatchMode=yes", host, "cat /dev/shm/schwung-display-live"], { stdio: ["ignore", "pipe", "ignore"] });
const g = createDisplay("build/fonts");
for (let page = 0; page < 8; page++) for (let col = 0; col < W; col++)
    for (let bit = 0; bit < 8; bit++) g.set_pixel(col, page * 8 + bit, (raw[page * W + col] >> bit) & 1);
g.savePng(process.argv[2] || "build/screens/move.png");
console.log(`${raw.length} bytes`);
