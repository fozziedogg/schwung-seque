/*
 * Euclid: a two-voice rhythm generator per track. Each voice spreads `hits`
 * over `steps` (Bjorklund), rotated, at its own rate, with its own note,
 * velocity and length; a boolean decides what plays where both hit at once.
 * Pure parts here (unit-tested natively); the engine runs the clock.
 * Mirror of src/lib/euclid.mjs (euclid(), the pattern) and the UI's voices.
 */
#ifndef SEQUE_EUCLID_H
#define SEQUE_EUCLID_H

#include <stdint.h>

#define EUC_MAX_STEPS 64

/* Same order as the UI (src/lib/euclid.mjs BOOLS). */
enum { EUC_OR = 0, EUC_XOR, EUC_AND, EUC_SUB, EUC_A_FIRST, EUC_B_FIRST, EUC_ACC, EUC_BOOLS };   /* ACC: A plays; where B hits too, A is accented */

/* E(hits, steps) rotated right by rot, as a bit mask (bit i = step i). */
uint64_t euc_pattern(int hits, int steps, int rot);

/* Which voices play when A and/or B hit at the same moment: bit 0 = A, bit 1 = B. */
int euc_combine(int op, int a, int b);

#endif
