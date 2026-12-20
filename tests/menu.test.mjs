import { test } from "node:test";
import assert from "node:assert/strict";
import { createMenu } from "../src/lib/menu.mjs";

function page() {
    const v = { a: 0, b: 5, hidden: 1 };
    let showB = true;
    return {
        v, setShowB: (x) => { showB = x; },
        p: {
            id: "p", title: "P", items: [
                { label: "A", options: ["x", "y", "z"], get: () => v.a, set: (n) => { v.a = n; } },
                { label: "B", min: 1, max: 9, step: 2, get: () => v.b, set: (n) => { v.b = n; }, visible: () => showB },
                { label: "C", min: 0, max: 3, get: () => v.hidden, set: (n) => { v.hidden = n; }, format: (n) => "#" + n },
            ],
        },
    };
}

test("jog moves the cursor, click edits, jog changes, clamps", () => {
    const m = createMenu(), { v, p } = page();
    m.toggle(p);
    assert.ok(m.open);
    m.jog(1); assert.equal(m.cursor, 1);
    m.click(); assert.ok(m.editing);
    m.jog(1); assert.equal(v.b, 7);
    m.jog(5); assert.equal(v.b, 9);
    m.click(); m.jog(-5); assert.equal(m.cursor, 0);
    m.click(); m.jog(-1); assert.equal(v.a, 0); m.jog(9); assert.equal(v.a, 2);
    assert.equal(m.valueText(p.items[0]), "z");
    assert.equal(m.valueText(p.items[2]), "#1");
});

test("hidden rows are skipped; the same page again closes", () => {
    const m = createMenu(), { p, setShowB } = page();
    setShowB(false);
    m.toggle(p);
    assert.deepEqual(m.rows().map((r) => r.label), ["A", "C"]);
    m.jog(5); assert.equal(m.cursor, 1);
    m.toggle(p); assert.ok(!m.open);
    m.toggle(p); m.toggle({ id: "other", title: "O", items: [] });
    assert.equal(m.page.id, "other");
});

test("back: stops editing, then closes, then reports nothing open", () => {
    const m = createMenu(), { p } = page();
    m.toggle(p); m.click();
    assert.equal(m.back(), true); assert.ok(m.open && !m.editing);
    assert.equal(m.back(), true); assert.ok(!m.open);
    assert.equal(m.back(), false);
});

test("sub-pages: click enters, Back returns to the parent row; actions run on click", () => {
    const m = createMenu();
    let ran = 0, v = 3;
    const sub = { id: "sub", title: "S", items: [{ label: "N", min: 0, max: 9, get: () => v, set: (x) => { v = x; } }] };
    const root = {
        id: "root", title: "R", items: [
            { label: "A", options: ["x"], get: () => 0, set() {} },
            { label: "Go", open: () => sub, value: () => "val" },
            { label: "Do", action: () => { ran++; } },
        ],
    };
    m.toggle(root);
    m.jog(1);
    assert.equal(m.valueText(m.rows()[1]), "val");
    m.click();
    assert.equal(m.page.id, "sub"); assert.equal(m.depth, 2);
    assert.ok(m.editing, "one setting: ready to change");
    m.jog(2);
    assert.equal(v, 5);
    assert.equal(m.back(), true);
    assert.equal(m.page.id, "root"); assert.equal(m.cursor, 1, "back on the row we left from");
    m.jog(1); m.click();
    assert.equal(ran, 1); assert.ok(!m.editing, "an action row is not edited");
    m.back(); assert.ok(!m.open);
    m.toggle(root); m.jog(1); m.click();
    m.toggle(root);
    assert.ok(!m.open, "the same button closes the whole menu, sub-pages too");
});

test("a page with one setting opens ready to change it; click or Back closes it", () => {
    let v = 50;
    const page = { id: "groove", title: "GROOVE", items: [{ label: "Swing", min: 50, max: 75, get: () => v, set: (x) => { v = x; } }] };
    const m = createMenu();
    m.toggle(page);
    assert.ok(m.editing, "editing at once");
    m.jog(3);
    assert.equal(v, 53, "the jog changes it right away");
    m.click();
    assert.ok(!m.open, "click: done");
    m.toggle(page); m.back();
    assert.ok(!m.open, "Back: closed in one press");
});

test("the cursor stays on its row when a change shows or hides rows above it", () => {
    const m = createMenu();
    let drum = false, dev = 0;
    const page = { id: "t", title: "T", items: [
        { label: "Drum only", visible: () => drum, get: () => 0, set() {}, options: ["A"] },
        { label: "Output", get: () => 0, set() {}, options: ["USB", "MOVE"] },
        { label: "Device", get: () => dev, set: (v) => { dev = v; drum = v === 2; }, options: ["MEL", "MOONO", "DRM"] },
        { label: "After", get: () => 0, set() {}, options: ["A"] },
    ] };
    m.toggle(page);
    m.jog(1);
    assert.equal(m.rows()[m.cursor].label, "Device");
    m.click(); m.jog(1); m.jog(1);                       /* to DRM: "Drum only" appears above */
    assert.equal(dev, 2);
    assert.equal(m.rows()[m.cursor].label, "Device", "still on Device");
    m.jog(-1);                                           /* back to MOONO: it goes again */
    assert.equal(dev, 1);
    assert.equal(m.rows()[m.cursor].label, "Device");
});

test("openAt: a page on one of its rows, already changing it; Back stops changing, then leaves", () => {
    const m = createMenu();
    let a = 0, b = 0;
    const row = { label: "B", options: ["X", "Y", "Z"], get: () => b, set: (x) => { b = x; } };
    const pg = { id: "t", title: "T", items: [{ label: "A", options: ["0", "1"], get: () => a, set: (x) => { a = x; } }, row] };
    m.toggle(pg);                                        /* already open: stays open, on that row */
    m.openAt(pg, row);
    assert.equal(m.cursor, 1);
    assert.equal(m.editing, true);
    m.jog(1);
    assert.deepEqual([a, b], [0, 1]);
    m.back();
    assert.equal(m.editing, false);
    assert.equal(m.open, true);
    m.back();
    assert.equal(m.open, false);
});
