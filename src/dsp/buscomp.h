/*
 * The Moonos' bus: a limiter on the sum of every MOONO track, always on, no controls (Move's own
 * tracks and USB gear never pass through seque's audio). Glue and colour are each Moono's own
 * (its FX page: COMP, COLR; user 2026-12-15: "simpler", each knowing its own sound).
 *
 * Ceiling 0.97, 1.5 ms lookahead: the gain ramps down in a straight line into a peak instead of
 * snapping down on it (the first limiter's instant drop clicked: user 2026-12-15, two Moonos),
 * then lets go over 80 ms. Below the ceiling nothing changes but the 1.5 ms delay.
 */
#ifndef SEQUE_BUSCOMP_H
#define SEQUE_BUSCOMP_H

#define BC_LA      66             /* lookahead, samples (1.5 ms at 44.1 kHz) */
#define BC_CEIL    0.97f

typedef struct {
    float dl[2 * BC_LA];          /* delayed stereo */
    float need[BC_LA];            /* each delayed sample's own gain target */
    float held[BC_LA];            /* the lowest coming, released slowly: averaged = a straight ramp into each peak */
    float hold, wmin, hsum;       /* the window's lowest need (wage: how old), the held values' sum */
    int wage, nsum, pos;
    float lim_g, lim_rel;
} buscomp_t;

void bc_init(buscomp_t *b, float sr);
/* in place, interleaved stereo */
void bc_process(buscomp_t *b, float *lr, int frames);

#endif
