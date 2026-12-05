#!/usr/bin/env node
/* Make seque's grooves.json from your own Ableton Live grooves (.agr).
 *
 *   node scripts/grooves.mjs "<Live>/Core Library/Grooves/Style/Funk Modern 16ths.agr" ...
 *
 * Before a file, options for that file only: --velocity <0..200> and
 * --timing <0..200> (% of the file's own: 35 = its accents a third as deep),
 * --name <text> (what seque shows), e.g.
 *   --velocity 35 --name "UK GARAGE" "<...>/2 Step Shuffled 16ths.agr"
 *
 * Writes grooves/grooves.json (10 grooves at most, in the order given);
 * scripts/deploy.sh copies it to the Move. Only Live's XML .agr files can be
 * read (Live's binary ones are skipped, with a note). The file stays on your
 * computer and your Move: it is not part of seque (git ignores it). */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseAgr, GROOVE_MAX } from "../src/lib/groove.mjs";

const args = process.argv.slice(2), files = [];
for (let i = 0, opts = {}; i < args.length; i++) {
    const m = /^--(velocity|timing|name)$/.exec(args[i]);
    if (m) { opts[m[1]] = args[++i]; continue; }
    files.push({ f: args[i], opts }); opts = {};
}
if (!files.length) { console.error("usage: node scripts/grooves.mjs [--velocity %] [--timing %] [--name text] <groove.agr> ..."); process.exit(1); }
const grooves = [];
for (const { f, opts } of files) {
    const g = parseAgr(readFileSync(f, "latin1"), f, opts);
    if (g.error) { console.log("skip  " + f.replace(/^.*\//, "") + ": " + g.error); continue; }
    if (grooves.length >= GROOVE_MAX) { console.log("skip  " + g.name + ": " + GROOVE_MAX + " already"); continue; }
    grooves.push(g);
    console.log("ok    " + g.name + " (" + g.len + " 16ths)");
}
const out = join(dirname(fileURLToPath(import.meta.url)), "..", "grooves", "grooves.json");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify({ grooves }) + "\n");
console.log("wrote " + out + " (" + grooves.length + " grooves)");
