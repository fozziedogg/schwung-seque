/*
 * LFOs (user, 2026-11-28/29): one per track, live: never written into steps,
 * Capture ignores them. The DSP runs them (src/dsp/lfo.c); this is what the
 * UI keeps, shows and sends. Pure, unit-tested.
 *
 * Shapes, destinations and retrigger are in the DSP's order (lfo.h).
 */

export const LFO_SHAPES = ["SINE", "TRI", "RAMP UP", "RAMP DN", "SQUARE", "S&H", "SMOOTH"];
export const LFO_SHORT = ["SIN", "TRI", "RMP+", "RMP-", "SQR", "S&H", "SMTH"];
export const LFO_DESTS = ["VELO", "LEN", "TUNE", "WOBBLE", "DRIFT", "CC"];
export const LFO_RETRIG = ["Free", "Play", "Pattern"];

/* Synced: note values and bars, 24 pulses a quarter; 1/16 and 1/8 (user 2026-12-12). Saved by
 * pulses (sps), so adding values never moves a saved rate. */
export const LFO_SYNC_RATES = [
    { label: "1/16", pulses: 6 }, { label: "1/8", pulses: 12 }, { label: "1/4", pulses: 24 }, { label: "1/2", pulses: 48 }, { label: "1 BAR", pulses: 96 },
    { label: "2 BARS", pulses: 192 }, { label: "3 BARS", pulses: 288 }, { label: "4 BARS", pulses: 384 },
    { label: "6 BARS", pulses: 576 }, { label: "8 BARS", pulses: 768 }, { label: "12 BARS", pulses: 1152 },
    { label: "16 BARS", pulses: 1536 }, { label: "24 BARS", pulses: 2304 }, { label: "32 BARS", pulses: 3072 },
    { label: "48 BARS", pulses: 4608 }, { label: "64 BARS", pulses: 6144 },
];
/* Free: seconds a cycle, 0.1 to 30, fine (user, 2026-11-29): 0.05 s steps
 * to 1 s, 0.1 s to 3 s, 0.25 s to 10 s, 1 s to 30 s. */
const FREE_MS = [];
for (let ms = 100; ms < 1000; ms += 50) FREE_MS.push(ms);
for (let ms = 1000; ms < 3000; ms += 100) FREE_MS.push(ms);
for (let ms = 3000; ms < 10000; ms += 250) FREE_MS.push(ms);
for (let ms = 10000; ms <= 30000; ms += 1000) FREE_MS.push(ms);
export const LFO_FREE_RATES = FREE_MS.map((ms) => ({ label: String(+(ms / 1000).toFixed(2)).replace(/^0\./, ".") + "S", ms }));
const syncIndex = (p) => Math.max(0, LFO_SYNC_RATES.findIndex((r) => r.pulses === p));
/* the first table (saves before sps) started at 1/4: its index k is 1/16 and 1/8 later */
const OLD_SYNC_OFFSET = 2;
const freeIndex = (ms) => LFO_FREE_RATES.reduce((b, r, k) => (Math.abs(r.ms - ms) < Math.abs(LFO_FREE_RATES[b].ms - ms) ? k : b), 0);
/* The first table (saves from 2026-11-28/29 before fms): index -> ms. */
const OLD_FREE_MS = [100, 150, 200, 300, 400, 500, 750, 1000, 1500, 2000, 3000, 4000, 5000, 7500, 10000, 15000, 20000, 30000];

/* A shape at phase p (0..1), -1..1, as the DSP's lfo_shape; S&H / smooth
 * step through `rnd` (one value a cycle; `cycle` picks which), for drawing. */
export const LFO_DRAW_RANDOM = [0.6, -0.5, 0.9, -0.2, -0.85, 0.3];
export function lfoShape(shape, p, cycle = 0, rnd = LFO_DRAW_RANDOM) {
    const ph = p - Math.floor(p);
    const a = rnd[((cycle % rnd.length) + rnd.length) % rnd.length], b = rnd[(cycle + 1) % rnd.length];
    switch (shape) {
    case 0: return Math.sin(2 * Math.PI * ph);
    case 1: return ph < 0.25 ? 4 * ph : ph < 0.75 ? 2 - 4 * ph : 4 * ph - 4;
    case 2: return 2 * ph - 1;
    case 3: return 1 - 2 * ph;
    case 4: return ph < 0.5 ? 1 : -1;
    case 5: return b;
    case 6: return a + (b - a) * (1 - Math.cos(Math.PI * ph)) / 2;
    default: return 0;
    }
}

export function lfoDefaults() {
    return { on: 0, shape: 0, dest: 0, depth: 50, sync: 1, srate: syncIndex(96), frate: freeIndex(1000), retrig: 0, uni: 0, cc: 74, ccch: -1 };   /* CC: 74 (often the filter), on the track's channel */   /* sine, VELO, 50%, 1 bar (free: 1 s), bipolar */
}

/* The rate shown: synced or free. */
export function lfoRateLabel(l) { return l.sync ? LFO_SYNC_RATES[l.srate].label : LFO_FREE_RATES[l.frate].label; }

/* The DSP command's arguments after the track: on shape dest depth sync rate retrig unipolar cc cc-channel cc-base.
 * base: where the CC moves from (the CC knob's value; none: 64, or 0 / 127 unipolar). */
export function lfoArgs(l, base) {
    return [l.on ? 1 : 0, l.shape, l.dest, l.depth, l.sync ? 1 : 0, l.sync ? LFO_SYNC_RATES[l.srate].pulses : LFO_FREE_RATES[l.frate].ms, l.retrig, l.uni ? 1 : 0, l.cc, l.ccch === undefined ? -1 : l.ccch, base === undefined ? (l.uni ? (l.depth >= 0 ? 0 : 127) : 64) : base];
}

/* A saved LFO back (anything missing or out of range: the default). */
export function restoreLfo(src) {
    const d = lfoDefaults();
    if (!src || typeof src !== "object") return d;
    const int = (v, lo, hi, def) => (Number.isInteger(v) && v >= lo && v <= hi ? v : def);
    return {
        on: int(src.on, 0, 1, d.on), shape: int(src.shape, 0, LFO_SHAPES.length - 1, d.shape), dest: int(src.dest, 0, LFO_DESTS.length - 1, d.dest),
        depth: int(src.depth, -100, 100, d.depth), sync: int(src.sync, 0, 1, d.sync),
        srate: Number.isInteger(src.sps) && LFO_SYNC_RATES.some((r) => r.pulses === src.sps) ? syncIndex(src.sps)
            : Number.isInteger(src.srate) && src.srate >= 0 && src.srate + OLD_SYNC_OFFSET < LFO_SYNC_RATES.length ? src.srate + OLD_SYNC_OFFSET : d.srate,
        /* the free rate is saved as ms (fms); older saves: an index into the first table */
        frate: Number.isInteger(src.fms) ? freeIndex(src.fms) : Number.isInteger(src.frate) && src.frate >= 0 && src.frate < OLD_FREE_MS.length ? freeIndex(OLD_FREE_MS[src.frate]) : d.frate,
        retrig: int(src.retrig, 0, LFO_RETRIG.length - 1, d.retrig), uni: int(src.uni, 0, 1, d.uni), cc: int(src.cc, 0, 127, d.cc), ccch: int(src.ccch, -1, 15, d.ccch),
    };
}
