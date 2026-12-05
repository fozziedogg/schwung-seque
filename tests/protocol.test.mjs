import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeCommand, encodeBatch, parseStatus, createOutbox, MAX_BATCH_CHARS }
    from "../src/lib/protocol.mjs";

test("encodes commands and batches", () => {
    assert.equal(encodeCommand("non", [0, 60, 100]), "non 0 60 100");
    assert.equal(encodeCommand("panic"), "panic");
    assert.equal(encodeBatch(7, ["ping 1", "panic"]), "7|ping 1;panic");
    assert.throws(() => encodeCommand("non", [1.5]));
    assert.throws(() => encodeCommand("Bad!"));
});

test("parses status, rejects empty", () => {
    assert.deepEqual(parseStatus("ver=1,ack=12,pong=3"), { ver: 1, ack: 12, pong: 3 });
    assert.equal(parseStatus(""), null);
    assert.deepEqual(parseStatus("ver=47,lfo=--a-p,drf=3_12.9_-4"), { ver: 47, lfo: "--a-p", drf: { 3: 12, 9: -4 } }, "LFO and DRIFT fields");
    assert.deepEqual(parseStatus("drf=").drf, {});
    assert.equal(parseStatus(null), null);
});

test("outbox sends in order and drops acknowledged batches", () => {
    const ob = createOutbox();
    ob.queue("ping 1");
    assert.equal(ob.nextSend(0), "1|ping 1");
    assert.equal(ob.nextSend(1), null);
    ob.queue("ping 2");
    assert.equal(ob.nextSend(2), "2|ping 2");
    ob.onAck(2, 3);
    assert.equal(ob.inflightCount, 0);
});

test("outbox resends from the first lost batch, in order", () => {
    const ob = createOutbox();
    ob.queue("a"); assert.equal(ob.nextSend(0), "1|a");
    ob.queue("b"); assert.equal(ob.nextSend(1), "2|b");
    ob.queue("c"); assert.equal(ob.nextSend(2), "3|c");
    ob.onAck(1, 10);                       /* 2 and 3 lost */
    assert.equal(ob.nextSend(10), "2|b");
    assert.equal(ob.nextSend(11), "3|c");
});

test("outbox does not treat a just-sent batch as lost", () => {
    const ob = createOutbox();
    ob.queue("a"); ob.nextSend(5);
    ob.onAck(0, 6);
    assert.equal(ob.nextSend(6), null);
});

test("outbox splits long queues into batches that fit", () => {
    const ob = createOutbox();
    for (let i = 0; i < 40; i++) ob.queue(encodeCommand("non", [0, 60 + i, 100]));
    const sent = [];
    for (let t = 0; t < 10; t++) { const s = ob.nextSend(t); if (s) sent.push(s); }
    assert.ok(sent.length >= 2);
    for (const s of sent) assert.ok(s.length <= MAX_BATCH_CHARS, s.length);
    const all = sent.map(s => s.split("|")[1]).join(";").split(";");
    assert.equal(all.length, 40);
});
