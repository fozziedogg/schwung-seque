/*
 * UI <-> DSP command protocol. Pure: no host globals, unit-tested with Node.
 *
 * The UI never writes DSP state directly. It queues small text commands,
 * and once per tick sends them as ONE batch through a single set_param:
 *
 *     "<seq>|<cmd>;<cmd>;..."     e.g.  "17|non 0 60 100;ping 5"
 *
 * The DSP applies a batch only if seq == last_applied + 1, so a lost or
 * duplicated write can never reorder or double-apply edits. The UI learns
 * last_applied ("ack") from the status read and re-sends anything after it.
 *
 * Status comes back as "k=v,k=v,..." with integer values.
 */

export const MAX_BATCH_CHARS = 200;   /* the DSP's parse buffer is 256 */
const LOST_TICKS = 3;                 /* a write lands within ~1 SPI frame */

export function encodeCommand(op, args = []) {
    for (const a of args) {
        if (!Number.isInteger(a)) throw new Error(`arg must be an integer: ${op} ${a}`);
    }
    if (!/^[a-z]{1,8}$/.test(op)) throw new Error(`bad op: ${op}`);
    return args.length ? `${op} ${args.join(" ")}` : op;
}

export function encodeBatch(seq, commands) {
    return `${seq}|${commands.join(";")}`;
}

export function parseStatus(text) {
    const out = {};
    if (typeof text !== "string" || text.length === 0) return null;
    for (const part of text.split(",")) {
        const eq = part.indexOf("=");
        if (eq <= 0) continue;
        const key = part.slice(0, eq), raw = part.slice(eq + 1);
        if (key === "lfo") { out.lfo = raw; continue; }     /* per track: a..p (low..high), - = off */
        if (key === "d") { out.d = raw; continue; }         /* pass capture's items (get_param "pass:"), "." joined */
        if (key === "drf") {                                /* DRIFT: "t_pulses" joined by "." -> { t: pulses } */
            out.drf = {};
            for (const e of raw.split(".")) { const [t, p] = e.split("_").map(Number); if (Number.isInteger(t) && Number.isInteger(p)) out.drf[t] = p; }
            continue;
        }
        const v = Number(raw);
        if (Number.isFinite(v)) out[key] = v;
    }
    return out;
}

/*
 * Outbox: holds commands, splits them into batches that fit the DSP buffer,
 * and keeps every batch until the DSP acknowledges it.
 *
 *   queue(cmd)        add a command
 *   nextSend(now)     the batch text to send this tick, or null
 *   onAck(ack)        drop batches the DSP has applied
 *
 * One batch is sent per tick. An unacknowledged batch is re-sent after
 * resendTicks; the DSP ignores it if it already applied it.
 */
export function createOutbox({ resendTicks = 30, startSeq = 1 } = {}) {
    let nextSeq = startSeq;
    let pending = [];            /* commands not yet in a batch */
    const inflight = [];         /* { seq, text, sentAt } in seq order */

    function seal() {
        while (pending.length) {
            const cmds = [];
            let len = 12;        /* room for "<seq>|" */
            while (pending.length && len + pending[0].length + 1 <= MAX_BATCH_CHARS) {
                len += pending[0].length + 1;
                cmds.push(pending.shift());
            }
            if (!cmds.length) throw new Error("command longer than a batch");
            inflight.push({ seq: nextSeq, text: encodeBatch(nextSeq, cmds), sentAt: -1 });
            nextSeq++;
        }
    }

    return {
        queue(cmd) { pending.push(cmd); },
        nextSend(tick) {
            seal();
            /* Oldest first: the DSP only accepts the next seq in order. */
            const b = inflight.find(x => x.sentAt < 0 || tick - x.sentAt >= resendTicks);
            if (!b) return null;
            b.sentAt = tick;
            return b.text;
        },
        onAck(ack, tick) {
            while (inflight.length && inflight[0].seq <= ack) inflight.shift();
            /* Still unacknowledged LOST_TICKS after sending: the write was lost
             * (or dropped as out of order). Resend it, and everything after it,
             * in order. Younger batches may simply not have been applied yet. */
            for (const b of inflight) {
                if (b.sentAt >= 0 && tick - b.sentAt >= LOST_TICKS) b.sentAt = -1;
            }
        },
        get inflightCount() { return inflight.length; },
        get lastSeq() { return nextSeq - 1; },
    };
}
