/*
 * LFOs: slow modulation of what a track plays (user, 2026-11-28/29). One per
 * track, live (not part of a pattern, never written into steps). Pure parts
 * here (unit-tested natively); the engine advances the phase and applies the
 * value as each note starts. Mirror of src/lib/lfo.mjs (lfoShape).
 */
#ifndef SEQUE_LFO_H
#define SEQUE_LFO_H

#include <stdint.h>

/* Shapes, in the UI's order (LFO_SHAPES). */
enum { LFO_SINE = 0, LFO_TRI, LFO_RAMP_UP, LFO_RAMP_DOWN, LFO_SQUARE, LFO_SH, LFO_SMOOTH, LFO_SHAPES };
/* Destinations (LFO_DESTS): velocity, length, tune (scale steps); wobble (the
 * track's timing follows the LFO: depth 100% = up to a step from its place);
 * drift (the track slides away for good, Reich phasing: depth% of a step per
 * cycle, the shape not used). */
enum { LFO_VELO = 0, LFO_LEN, LFO_TUNE, LFO_WOBBLE, LFO_DRIFT, LFO_CC, LFO_DESTS };   /* CC: a CC number, sent as it moves */
/* When the phase restarts: never, on Play, on a pattern switch. */
enum { LFO_RT_FREE = 0, LFO_RT_PLAY, LFO_RT_PATTERN };

typedef struct {
    int32_t on, shape, dest, depth;     /* depth -100..100 (bipolar) */
    int32_t sync;                       /* 1 = rate in pulses (tempo), 0 = rate in ms */
    int32_t rate;                       /* pulses or ms per cycle */
    int32_t retrig;                     /* LFO_RT_* */
    int32_t uni;                        /* 1 = unipolar: 0..1 (moves one way only), 0 = bipolar: -1..1 */
    int32_t cc, cc_ch;                  /* LFO_CC: the CC number; its channel (-1 = the track's) */
    int32_t cc_base;                    /* LFO_CC: where it moves from (the CC knob's value) */
    int32_t cc_last, cc_wait;           /* the value last sent (-1 none), samples until the next may go */
    double  phase;                      /* 0..1 */
    float   a, b;                       /* random values: the last and the next (S&H holds b) */
    uint32_t rng;
} lfo_t;

void lfo_init(lfo_t *l, uint32_t seed);
/* The shape at `phase` (0..1), -1..1; a / b: the random values (S&H = b, smooth = a to b). */
float lfo_shape(int shape, double phase, float a, float b);
/* Move on by `cycles` (a fraction of a cycle); a new random value at each wrap. */
void lfo_advance(lfo_t *l, double cycles);
/* Now, times depth: -1..1 bipolar, 0..1 unipolar (times depth's sign); 0 when off. */
/* The CC value now, from cc_base: bipolar around it; unipolar up from it (+ depth) or down (-). */
int lfo_cc_value(const lfo_t *l);
float lfo_now(const lfo_t *l);
void lfo_restart(lfo_t *l);

#endif
