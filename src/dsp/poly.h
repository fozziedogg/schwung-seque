/*
 * POLY: two 4-step sequencers advanced by four clock dividers (÷1..16 of the
 * mode's rate), each routed to sequencer 1, 2, both or neither; a sequencer
 * moves on (and plays) on every base tick where any of its rhythms fires.
 * Pure parts here (unit-tested natively); the engine runs the clock.
 * Mirror of src/lib/poly.mjs (polyFires).
 */
#ifndef SEQUE_POLY_H
#define SEQUE_POLY_H

#define POLY_RHYTHMS 4
#define POLY_STEPS 4
#define POLY_DIV_MAX 16

/* Which sequencers fire on base tick `tick` (from the origin): bit 0 = S1, bit 1 = S2. */
int poly_fires(const int div[POLY_RHYTHMS], const int route[POLY_RHYTHMS], long tick);

/* Base ticks until the rhythms and both sequencers' positions are back in
 * line (polyCycleTicks in the UI), at most `cap`. */
long poly_cycle_ticks(const int div[POLY_RHYTHMS], const int route[POLY_RHYTHMS], long cap);

#endif
