/*
 * Knob detents per value: a setting with only a few values needs several
 * detents to move one value, so it doesn't flip with the slightest touch.
 * Wide ranges (velocity, CC values) still move one value per detent.
 * Turning back the other way, letting go of the knob, or the knob changing
 * job all drop the partial count. Pure, unit-tested.
 */

export const DETENTS_PER_VALUE = {
    /* few values: 4 detents each */
    size: 4, inv: 4, spread: 4, bass: 4, hold: 4, rat: 4, speed: 4,
    transOct: 4, tuneOct: 4, atuneOct: 4,                  /* Shift: octave jumps */
    /* medium ranges: 2 */
    trans: 2, atune: 2, nudge: 2, dnudge: 2, cond: 2, prob: 2, strum: 2, sstrum: 2, tune: 2, rvel: 2,
    ehits: 2, erot: 2, esteps: 2, ebool: 4, erate: 4, etune: 2, evel: 1, elen: 1,
    cc: 1, ccopt: 3, ldep: 1, lrate: 3, lshape: 3, ldest: 3, lratef: 1, lpol: 3, lsync: 3, mut: 1, spice: 2, sfocus: 1, dens: 1, grange: 2, move: 4, vary: 2, gvel: 1, glen: 1, gtune: 2, grate: 4, gsteps: 2,
    ptrn: 4, eplay: 4, trole: 4, gstu: 3, gsts: 4, eoct: 4, aspd: 4, arange: 4, dist: 2, aptn: 4, arng: 4,
    pvel: 1, plen: 1, ptune: 2, prate: 4, pdiv: 2, harm: 2, fmode: 4, ssize: 4, sinv: 4, sspread: 4, frng: 1, fphr: 4, drift: 1,
    /* wide ranges: 1 (vel, cc, and anything not listed) */
};

export function detentsFor(role) { return DETENTS_PER_VALUE[role] || 1; }

export function createDetents() {
    const acc = new Map();                /* knob -> { role, sum } */
    return {
        /* Detents in, whole value steps out (0 while still building up). */
        feed(knob, role, delta) {
            const n = detentsFor(role);
            if (n === 1) { acc.delete(knob); return delta; }
            let a = acc.get(knob);
            if (!a || a.role !== role || Math.sign(a.sum) === -Math.sign(delta)) a = { role, sum: 0 };
            a.sum += delta;
            const steps = Math.trunc(a.sum / n) || 0;     /* never -0 */
            a.sum -= steps * n;
            acc.set(knob, a);
            return steps;
        },
        /* Partial progress toward the next value, -1..1 (for drawing). */
        partial(knob) { const a = acc.get(knob); return a ? a.sum / detentsFor(a.role) : 0; },
        reset(knob) { acc.delete(knob); },
    };
}
