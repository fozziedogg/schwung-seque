/*
 * Loop mode gestures, Move-style (manual 12.1). Pure, unit-tested.
 *
 * In Loop mode the step buttons are PAGES (Move: bars), 16 steps each:
 *   press two pages (held together, or one after the other): loop from the
 *     lower to the higher
 *   double-tap a page, or press the same page twice: loop just that page
 *   jog: lengthen / shorten a page at a time; fine (Shift): a step at a time
 *
 * A loop is { start, len } in steps; pages are `page` steps, `pages` of them.
 */

export const DOUBLE_TAP_MS = 300;

export function createLoopEdit(pages = 4, page = 16) {
    let pending = -1;                     /* first page of a two-page gesture */
    let lastPage = -1, lastAt = -1e9;
    const total = pages * page;
    return {
        get pending() { return pending; },
        reset() { pending = -1; lastPage = -1; lastAt = -1e9; },
        /* page button p -> new loop { start, len }, or null while waiting for the second */
        press(p, now) {
            if (p < 0 || p >= pages) return null;
            if (p === lastPage && now - lastAt < DOUBLE_TAP_MS) {
                pending = -1; lastPage = -1;
                return { start: p * page, len: page };
            }
            lastPage = p; lastAt = now;
            if (pending < 0) { pending = p; return null; }
            const a = Math.min(pending, p), b = Math.max(pending, p);
            pending = -1;
            return { start: a * page, len: (b - a + 1) * page };
        },
        /* coarse: to the next / previous page boundary of the loop end */
        jog(loop, delta, fine = false) {
            const max = total - loop.start;
            if (fine) return { start: loop.start, len: Math.max(1, Math.min(max, loop.len + delta)) };
            const end = loop.start + loop.len;                       /* one past the last step */
            let target = delta > 0 ? (Math.floor(end / page) + delta) * page
                                   : (Math.ceil(end / page) + delta) * page;
            let len = target - loop.start;
            if (len < 1) len = Math.min(page, max, Math.max(1, loop.len));
            return { start: loop.start, len: Math.max(1, Math.min(max, len)) };
        },
    };
}
