#include "pads.h"
#include <string.h>

void pads_init(pads_t *p, midi_out_t *out) {
    memset(p, 0, sizeof(*p));
    p->out = out;
    p->ch = -1;
    for (int i = 0; i < PADS_COUNT; i++) { p->map[i].notes[0] = (int16_t)(36 + i); p->map[i].count = 1; }
}

static void start_note(pads_t *p, int pad, int note, int vel) {
    pad_slot_t *s = &p->sounding[pad];
    if (s->count >= PADS_CHORD_MAX) return;
    mo_note_on(p->out, p->ch, note, vel);
    s->notes[s->count++] = (int16_t)note;
}

void pads_release(pads_t *p, int pad) {
    if (pad < 0 || pad >= PADS_COUNT) return;
    for (int i = 0; i < p->npending; ) {
        if (p->pending[i].pad == pad) p->pending[i] = p->pending[--p->npending];
        else i++;
    }
    pad_slot_t *s = &p->sounding[pad];
    const int n = s->count;
    s->count = 0;                             /* (so it doesn't count as sounding below) */
    /* A note another held pad is sounding too (chords sharing notes, played
     * legato) stays on: its note-off would cut the other chord's. */
    if (p->ch >= 0) for (int k = 0; k < n; k++) if (!pads_sounding(p, s->notes[k])) mo_note_off(p->out, p->ch, s->notes[k]);
}

int pads_sounding(const pads_t *p, int note) {
    for (int i = 0; i < PADS_COUNT; i++)
        for (int k = 0; k < p->sounding[i].count; k++) if (p->sounding[i].notes[k] == note) return 1;
    return 0;
}

void pads_release_all(pads_t *p) {
    for (int i = 0; i < PADS_COUNT; i++) pads_release(p, i);
    p->npending = 0;
}

void pads_set_channel(pads_t *p, int ch) {
    pads_release_all(p);
    p->ch = (ch >= 0 && ch <= 15) ? ch : -1;
}

void pads_set_note(pads_t *p, int pad, int note) {
    if (pad < 0 || pad >= PADS_COUNT) return;
    p->map[pad].count = (note >= 0 && note <= 127) ? 1 : 0;
    p->map[pad].notes[0] = (int16_t)note;
}

void pads_set_chord(pads_t *p, int pad, const int32_t *notes, int n) {
    if (pad < 0 || pad >= PADS_COUNT) return;
    pad_slot_t *m = &p->map[pad];
    m->count = 0;
    for (int k = 0; k < n && m->count < PADS_CHORD_MAX; k++)
        if (notes[k] >= 0 && notes[k] <= 127) m->notes[m->count++] = (int16_t)notes[k];
}

void pads_set_strum(pads_t *p, int samples) { p->strum = samples < 0 ? 0 : samples; }

void pads_press(pads_t *p, int pad, int vel) {
    if (pad < 0 || pad >= PADS_COUNT || p->ch < 0) return;
    pads_release(p, pad);                     /* a re-press restarts the pad */
    const pad_slot_t *m = &p->map[pad];
    for (int k = 0; k < m->count; k++) {
        if (k == 0 || p->strum == 0) { start_note(p, pad, m->notes[k], vel); continue; }
        if (p->npending >= PADS_PENDING_MAX) break;
        p->pending[p->npending++] = (pad_pending_t){ (int8_t)pad, (int8_t)m->notes[k], (int8_t)vel, k * p->strum };
    }
}

void pads_block(pads_t *p, int frames) {
    for (int i = 0; i < p->npending; ) {
        pad_pending_t *q = &p->pending[i];
        q->delay -= frames;
        if (q->delay <= 0) {
            start_note(p, q->pad, q->note, q->vel);
            p->pending[i] = p->pending[--p->npending];
        } else {
            i++;
        }
    }
}
