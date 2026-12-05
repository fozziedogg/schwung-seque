import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/* Schwung's Help viewer: the top level must have children; a line is never
 * wrapped (about 20 characters fit) and the font is ASCII only. */
test("help.json: children at the top, every line ASCII and 20 characters at most", () => {
    const h = JSON.parse(readFileSync(new URL("../src/help.json", import.meta.url), "utf8"));
    assert.ok(Array.isArray(h.children) && h.children.length);
    const walk = (n) => {
        if (n.children) return n.children.forEach(walk);
        assert.ok(Array.isArray(n.lines), n.title);
        for (const l of n.lines) { assert.ok(l.length <= 20, JSON.stringify(l)); assert.match(l, /^[ -~]*$/, JSON.stringify(l)); }
    };
    h.children.forEach(walk);
});
