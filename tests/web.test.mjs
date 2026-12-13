import { test } from "node:test";
import assert from "node:assert/strict";
import { webState, webCommand } from "../src/lib/web.mjs";

test("the page's snapshot: a flat object of strings, lists as JSON text", () => {
    const s = JSON.parse(webState({ project: "SONG", n: 3, list: [{ id: 1, name: "A" }] }));
    assert.deepEqual(s, { project: "SONG", n: "3", list: '[{"id":1,"name":"A"}]' });
    assert.ok(Object.values(s).every((v) => typeof v === "string"));
});

test("a command from the page: an object with an op, anything else ignored", () => {
    assert.deepEqual(webCommand('{"op":"hello","seq":4}'), { op: "hello", seq: 4 });
    for (const bad of ["", "nope", "[1]", '{"seq":1}', '{"op":""}', null, 5]) assert.equal(webCommand(bad), null, String(bad));
});
