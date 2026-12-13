/*
 * The browser page (Schwung's Tool tab at move.local:7700; src/web_ui.html): what seque tells it
 * and what it asks. Both go through the DSP's mailbox (src/dsp/web.c): the UI sets "web_state",
 * a flat JSON object of strings (the manager drops anything else), and takes the page's commands
 * from "web_in". Pure, unit-tested.
 */

export const WEB_EVERY = 10;           /* ticks between looks at the mailbox (~4 a second) */
export const WEB_RESEND_MS = 10000;    /* the snapshot again, unchanged, in case a write was lost */

/* The page's snapshot: every value a string (lists and objects as JSON text inside). */
export function webState(fields) {
    const out = {};
    for (const [k, v] of Object.entries(fields)) out[k] = typeof v === "string" ? v : JSON.stringify(v);
    return JSON.stringify(out);
}

/* A command from the page: { op, seq, ... }, or null if it isn't one. */
export function webCommand(text) {
    if (typeof text !== "string" || !text) return null;
    let c;
    try { c = JSON.parse(text); } catch (_e) { return null; }
    if (!c || typeof c !== "object" || Array.isArray(c) || typeof c.op !== "string" || !c.op) return null;
    return c;
}
