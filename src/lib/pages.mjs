/*
 * Step pages (Move's schema): 4 pages of 16 steps. Pure, unit-tested.
 * A track: { start, length, steps[64] }.
 */

import { PAGE, PAGES, STEPS } from "./model.mjs";

export function pageOf(i) { return Math.floor(i / PAGE); }

/* The page the loop ends on. */
export function loopLastPage(tr) { return pageOf(tr.start + tr.length - 1); }

/* The furthest page you can go to: one past the loop or the last page with
 * notes, whichever is later (the "+" page, Move). */
export function maxPage(tr) {
    let last = loopLastPage(tr);
    for (let i = STEPS - 1; i >= 0; i--) if (tr.steps[i].length) { last = Math.max(last, pageOf(i)); break; }
    return Math.min(PAGES - 1, last + 1);
}

/* A page exists if the loop covers it or it has steps on it. */
export function pageExists(tr, p) {
    const pLo = p * PAGE, pHi = pLo + PAGE - 1;
    if (pHi >= tr.start && pLo <= tr.start + tr.length - 1) return true;
    for (let i = pLo; i <= pHi; i++) if (tr.steps[i].length) return true;
    return false;
}
