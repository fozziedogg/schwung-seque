/*
 * Settings menus, Move-style: turn the jog to move between rows, click to
 * edit a row, turn to change it, click again to finish. Pure, unit-tested.
 *
 * A page is { id, title, items }. Each item:
 *   { label, get() -> value, set(value), options: [names] }        a list
 *   { label, get(), set(), min, max, step?, format?(v) -> string }  a number
 *   { label, open() -> page, value?() -> string }                    a sub-page (click enters)
 *   { label, action(), value?() -> string }                          click runs action()
 *   { label, visible?() -> bool }                                    optional
 * set() is only called when the value changes. Back goes up one level.
 */

export function createMenu() {
    const stack = [];                     /* [{ page, cursor, item }], last = shown */
    let editing = false;

    const top = () => stack[stack.length - 1] || null;
    function rows() { const t = top(); return t ? t.page.items.filter((it) => !it.visible || it.visible()) : []; }
    /* The cursor stays on its row, not its position: a change that shows or hides rows above it
     * (a track turned into a drum track, mid-turn) mustn't move it onto another row. */
    function current() {
        const t = top();
        if (!t) return null;
        const r = rows();
        if (t.item) { const k = r.indexOf(t.item); if (k >= 0) t.cursor = k; }
        t.cursor = Math.max(0, Math.min(t.cursor, r.length - 1));
        t.item = r[t.cursor] || null;
        return t.item;
    }
    const editable = (it) => !!(it.options || it.min !== undefined);
    /* A page with one setting (Tempo, Groove): straight into changing it. */
    const single = () => { const r = rows(); return r.length === 1 && editable(r[0]); };

    function nudge(item, delta) {
        const v = item.get();
        let next;
        if (item.options) next = Math.max(0, Math.min(item.options.length - 1, v + delta));
        else next = Math.max(item.min, Math.min(item.max, v + delta * (item.step || 1)));
        if (next !== v) item.set(next);
    }

    return {
        get page() { const t = top(); return t ? t.page : null; },
        get open() { return stack.length > 0; },
        get cursor() { const t = top(); if (t) current(); return t ? t.cursor : 0; },
        get editing() { return editing; },
        get depth() { return stack.length; },
        rows,
        /* Opening the menu that is already open closes it (same button again). */
        toggle(p) {
            if (stack.length && stack[0].page.id === p.id) { stack.length = 0; editing = false; return; }
            stack.length = 0;
            stack.push({ page: p, cursor: 0 });
            editing = single();
        },
        /* Open a page on one of its rows, already changing it. */
        openAt(p, item) {
            stack.length = 0;
            stack.push({ page: p, cursor: 0, item });
            current();
            editing = editable(item);
        },
        close() { stack.length = 0; editing = false; },
        jog(delta) {
            const t = top();
            if (!t || delta === 0) return;
            if (editing) { const it = current(); if (it) nudge(it, delta); return; }
            current();
            t.cursor = Math.max(0, Math.min(rows().length - 1, t.cursor + delta));
            t.item = rows()[t.cursor] || null;
        },
        click() {
            const it = current();
            if (!it) return;
            if (it.open) { stack.push({ page: it.open(), cursor: 0 }); editing = single(); return; }
            if (it.action) { it.action(); return; }
            if (single()) { stack.pop(); editing = false; return; }   /* one setting: click = done */
            if (editable(it)) editing = !editing;
        },
        /* Back goes up one level: stop editing, else leave the page. False = nothing open. */
        back() {
            if (!stack.length) return false;
            if (editing && !single()) editing = false;
            else { stack.pop(); editing = single(); }
            return true;
        },
        /* What a row shows as its value. */
        valueText(item) {
            if (item.value) return item.value();
            if (item.open) return ">";
            if (item.action) return "";
            const v = item.get();
            if (item.options) return item.options[v];
            return item.format ? item.format(v) : String(v);
        },
    };
}
