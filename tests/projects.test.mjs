import { test } from "node:test";
import assert from "node:assert/strict";
import { createProjects, cleanName, nameTurn, copyName, autoName, NAME_CHARS, NAME_MAX, PROJECTS_NEW_MAX } from "../src/lib/projects.mjs";
import { createStore } from "../src/lib/store.mjs";
import { createTracks } from "../src/lib/model.mjs";

const DEF = { root: 0, scale: 0, src: 0, bpm10: 1200, clockOut: 0, swing: 50, velocity: 100, length: 4, sel: 0 };
const mkIo = () => {
    const files = new Map();
    return { files, read: (p) => (files.has(p) ? files.get(p) : null), write: (p, t) => { files.set(p, t); return true; }, ensureDir() {} };
};
const settings = (o = {}) => ({ ...DEF, fullVel: 0, quant: 100, metro: 0, metroLevel: 50, countIn: 1, recMode: 0, patQuant: 0, linkSwitch: 1, linkCopy: 1, mutMode: 0, repRates: [3, 5, 6, 7], ...o });
const tracksWith = (t, i, notes) => { const tr = createTracks(); tr[t].steps[i] = notes; return tr; };

test("names: cleaned to the jog's characters, auto names, copies numbered", () => {
    assert.equal(cleanName("my song!"), "MY SONG");
    assert.equal(cleanName("   "), "PROJECT");
    assert.equal(cleanName("ABCDEFGHIJKLMNOP").length, NAME_MAX);
    assert.equal(autoName(3), "PROJECT 03");
    assert.equal(copyName("SONG", ["SONG"]), "SONG 2");
    assert.equal(copyName("SONG 2", ["SONG", "SONG 2", "SONG 3"]), "SONG 4");
    assert.equal(copyName("ABCDEFGHIJKL", []).length, NAME_MAX, "long names are shortened to fit the number");
});

test("renaming by jog: turns the character at the cursor, wraps, adds past the end", () => {
    assert.equal(nameTurn("AB", 0, 1), "BB");
    assert.equal(nameTurn("AB", 1, -2), "A ", "B back two: A, then space");
    assert.equal(nameTurn("A", 0, -2), NAME_CHARS[NAME_CHARS.length - 1], "wraps backwards");
    assert.equal(nameTurn("AB", 2, 1), "ABA", "past the end: a new character");
});

test("first start: the old single save becomes PROJECT 01; autosave goes to the open project", () => {
    const io = mkIo();
    createStore(io, "/d").save(settings({ bpm10: 900 }), tracksWith(2, 5, [64]), null);   /* before projects */
    const pj = createProjects(io, "/d");
    const got = pj.load(DEF);
    assert.deepEqual(got.tracks[2].steps[5], [64], "old save carried over");
    assert.equal(got.settings.bpm10, 900);
    assert.deepEqual(pj.list(), [{ id: 1, name: "PROJECT 01" }]);
    assert.ok(io.files.has("/d/p1/state-a.json"));
    pj.save(settings(), tracksWith(0, 0, [60]), null);
    const again = createProjects(io, "/d").load(DEF);
    assert.deepEqual(again.tracks[0].steps[0], [60], "reopens the open project's newest save");
});

test("first start with nothing saved: an empty PROJECT 01", () => {
    const pj = createProjects(mkIo(), "/d");
    assert.equal(pj.load(DEF), null);
    assert.equal(pj.name, "PROJECT 01");
});

test("new / open / duplicate / rename / delete", () => {
    const io = mkIo();
    const pj = createProjects(io, "/d");
    pj.load(DEF);
    pj.save(settings({ bpm10: 1000 }), tracksWith(0, 0, [60]), null);
    const id2 = pj.create();
    assert.equal(pj.current, id2);
    assert.equal(pj.name, "PROJECT 02");
    assert.equal(pj.open(id2, DEF), null, "nothing saved in it yet");
    pj.save(settings({ bpm10: 1400 }), tracksWith(1, 1, [62]), null);
    const one = pj.open(1, DEF);
    assert.deepEqual(one.tracks[0].steps[0], [60]);
    assert.equal(one.settings.bpm10, 1000, "tempo belongs to the project");
    const dup = pj.duplicate();
    assert.equal(pj.name, "PROJECT 01 2");
    pj.save(settings({ bpm10: 1000 }), one.tracks, one.pats);
    assert.deepEqual(pj.open(dup, DEF).tracks[0].steps[0], [60], "the copy has the song");
    assert.ok(pj.rename(dup, "remix"));
    assert.equal(pj.name, "REMIX");
    assert.equal(pj.remove(dup), false, "can't delete the open project");
    pj.open(1, DEF);
    assert.ok(pj.remove(dup));
    assert.deepEqual(pj.names(), ["PROJECT 01", "PROJECT 02"]);
    assert.equal(io.files.get("/d/p" + dup + "/state-a.json"), "", "its save is blanked");
    const re = createProjects(io, "/d");
    re.load(DEF);
    assert.deepEqual(re.names(), ["PROJECT 01", "PROJECT 02"], "the list survives a restart");
    assert.equal(re.current, 1);
    assert.equal(re.create(), id2 + 2, "ids are never reused");
    assert.equal(re.name, "PROJECT 03");
});

test("reorder: a project to any place, the others closing up; kept across a restart", () => {
    const io = mkIo();
    const pj = createProjects(io, "/d");
    pj.load(DEF); pj.create("B"); pj.create("C"); pj.create("D");
    assert.deepEqual(pj.names(), ["PROJECT 01", "B", "C", "D"]);
    const d = pj.list()[3].id, a = pj.list()[0].id;
    assert.ok(pj.move(d, 0));
    assert.deepEqual(pj.names(), ["D", "PROJECT 01", "B", "C"]);
    assert.ok(pj.move(a, 99), "past the end: last");
    assert.deepEqual(pj.names(), ["D", "B", "C", "PROJECT 01"]);
    assert.equal(pj.move(999, 0), false, "no such project");
    const cur = pj.current;
    const re = createProjects(io, "/d"); re.load(DEF);
    assert.deepEqual(re.names(), ["D", "B", "C", "PROJECT 01"]);
    assert.equal(re.current, cur, "the open one stays open");
});

test("new and duplicate stop at 32 projects; an index with more (older versions: 64) still lists them all", () => {
    const io = mkIo();
    const pj = createProjects(io, "/d");
    pj.load(DEF);
    while (!pj.full) assert.ok(pj.create());
    assert.equal(pj.list().length, PROJECTS_NEW_MAX);
    assert.equal(pj.create(), 0); assert.equal(pj.duplicate(), 0);
    const idx = JSON.parse(io.files.get("/d/projects-a.json") || io.files.get("/d/projects-b.json"));
    const big = { ...idx, counter: idx.counter + 10, list: Array.from({ length: 40 }, (_, i) => ({ id: i + 1, name: "P" + (i + 1) })), nextId: 41 };
    io.files.set("/d/projects-a.json", JSON.stringify(big));
    const re = createProjects(io, "/d"); re.load(DEF);
    assert.equal(re.list().length, 40, "nothing hidden");
    assert.ok(re.full);
});

test("rig settings (clock, Setup, Workflow) stay when switching projects; tempo / key don't", () => {
    const io = mkIo();
    const pj = createProjects(io, "/d");
    pj.load(DEF);
    pj.save(settings({ root: 2, quant: 100 }), createTracks(), null);
    pj.create();
    pj.save(settings({ root: 5, quant: 50, src: 1, repRates: [1, 2, 3, 4] }), createTracks(), null);
    const one = pj.open(1, DEF);
    assert.equal(one.settings.root, 2, "key: the project's");
    assert.equal(one.settings.quant, 50, "Workflow: the rig's, the latest");
    assert.equal(one.settings.src, 1);
    assert.deepEqual(one.settings.repRates, [1, 2, 3, 4]);
});

test("a broken index copy: the other one is used", () => {
    const io = mkIo();
    const pj = createProjects(io, "/d");
    pj.load(DEF);
    pj.create();
    pj.rename(2, "SONG");
    const newest = ["/d/projects-a.json", "/d/projects-b.json"].sort((a, b) => JSON.parse(io.files.get(b)).counter - JSON.parse(io.files.get(a)).counter)[0];
    io.files.set(newest, "{not json");
    const re = createProjects(io, "/d");
    re.load(DEF);
    assert.deepEqual(re.names(), ["PROJECT 01", "PROJECT 02"], "the copy before the rename");
});
