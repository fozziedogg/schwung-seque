/*
 * Live pads, played straight from the DSP so they never wait for the UI tick.
 *
 * Each pad plays one note (Notes mode) or a chord (Chords mode), optionally
 * strummed: note k of the chord starts k * strum later. A held pad remembers
 * what it is sounding, so its release is right even if the map changed.
 * Pure apart from midi_out; unit-tested natively (tests/c/test_pads.c).
 */
#ifndef SEQUE_PADS_H
#define SEQUE_PADS_H

#include <stdint.h>
#include "midi_out.h"

#define PADS_COUNT       32
#define PADS_CHORD_MAX   6
#define PADS_PENDING_MAX 64

typedef struct {
    int16_t notes[PADS_CHORD_MAX];   /* what this pad plays; count 0 = silent */
    uint8_t count;
} pad_slot_t;

typedef struct { int8_t pad, note, vel; int32_t delay; } pad_pending_t;

typedef struct {
    midi_out_t *out;
    int32_t ch;                          /* -1 = pads off */
    int32_t strum;                       /* samples between a chord's notes */
    pad_slot_t map[PADS_COUNT];
    pad_slot_t sounding[PADS_COUNT];     /* notes each held pad has started */
    pad_pending_t pending[PADS_PENDING_MAX];
    int32_t npending;
} pads_t;

void pads_init(pads_t *p, midi_out_t *out);
/* Stop every pad note and change channel (-1 = pads off). */
void pads_set_channel(pads_t *p, int ch);
void pads_set_note(pads_t *p, int pad, int note);              /* -1 = silent */
void pads_set_chord(pads_t *p, int pad, const int32_t *notes, int n);
/* Is any pad sounding this note now? */
int pads_sounding(const pads_t *p, int note);
void pads_set_strum(pads_t *p, int samples);
void pads_press(pads_t *p, int pad, int vel);
void pads_release(pads_t *p, int pad);
void pads_release_all(pads_t *p);
void pads_block(pads_t *p, int frames);  /* start strummed notes that are due */

#endif
