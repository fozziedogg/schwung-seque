import { test } from "node:test";
import assert from "node:assert/strict";
import { libRead, libText, libPut, libRemove, libMove } from "../src/lib/devlib.mjs";
import { DEVICE_MAX } from "../src/lib/devices.mjs";

const dev = (name, extra = {}) => ({ name, params: [["CUT", "CUTOFF", 74], ["RES", "RESO", 71, { bi: true }]], ...extra });

test("reading devices.json: the usable ones, one per id, 16 at most, in its own form", () => {
    const text = JSON.stringify({ devices: [dev("A"), { name: "bad" }, dev("A"), ...Array.from({ length: 20 }, (_, i) => dev("D" + i))] });
    const l = libRead(text);
    assert.equal(l.length, DEVICE_MAX);
    assert.equal(l[0].id, "a"); assert.equal(l[1].id, "d0");
    assert.deepEqual(l[0].params[1], ["RES", "RESO", 71, { bi: true }]);
    assert.deepEqual(libRead("nope"), []);
    assert.deepEqual(libRead(libText(l)), l, "written and read back: the same");
});

test("add, change (the id stays), replace, refuse; delete and reorder", () => {
    let l = libRead(JSON.stringify([dev("A"), dev("B")]));
    let r = libPut(l, dev("C"));
    assert.equal(r.id, "c"); l = r.list;
    assert.equal(libPut(l, dev("C")).err, "YOU HAVE IT ALREADY");
    assert.equal(libPut(l, dev("C"), { replace: true }).list.length, 3);
    r = libPut(l, dev("Renamed"), { id: "c" });
    assert.equal(r.id, "c", "editing keeps the id (tracks remember it)");
    assert.equal(r.list[2].name, "RENAMED"); l = r.list;
    assert.equal(libPut(l, dev("X"), { id: "zzz" }).err, "NO SUCH DEVICE");
    assert.match(libPut(l, { name: "EMPTY", params: [] }).err, /NOT A USABLE/);
    assert.deepEqual(libMove(l, "c", 0).list.map((x) => x.id), ["c", "a", "b"]);
    assert.deepEqual(libRemove(l, "a").list.map((x) => x.id), ["b", "c"]);
    assert.equal(libRemove(l, "nope").err, "NO SUCH DEVICE");
    let full = libRead(JSON.stringify(Array.from({ length: DEVICE_MAX }, (_, i) => dev("F" + i))));
    assert.match(libPut(full, dev("ONE MORE")).err, /16 DEVICES/);
});
