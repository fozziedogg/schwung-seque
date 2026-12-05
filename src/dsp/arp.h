/*
 * Arpeggiator patterns and scale stepping. Pure, allocation-free, unit-tested
 * natively (tests/c/test_arp.c). The engine drives the timing.
 *
 * The notes (up to ARP_MAX_NOTES) are spread over `range` octaves; a pattern
 * maps a running index j (0, 1, 2, ...) to one of them. One CYCLE of a pattern
 * plays each of its places once; Steps / Distance move each cycle by
 * `dist` scale steps, `steps` cycles before starting over (Ableton-style).
 */
#ifndef SEQUE_ARP_H
#define SEQUE_ARP_H

#include <stdint.h>

#define ARP_MAX_NOTES 8
#define ARP_MAX_RANGE 4

/* Same order as the UI (src/lib/model.mjs ARP_PATTERNS). */
enum { ARP_UP = 0, ARP_DOWN, ARP_UPDOWN, ARP_DOWNUP, ARP_CONVERGE, ARP_DIVERGE,
       ARP_PINKY, ARP_THUMB, ARP_PLAYED, ARP_RANDOM, ARP_PATTERNS };

/* Places in one cycle of pattern p over m expanded notes (m = notes x range). */
int arp_cycle_len(int p, int m);
/* `note` moved `deg` steps through the scale (root, 12-bit mask); -1 if it leaves 0..127. */
int scale_step(int note, int deg, int root, uint16_t mask);

/* The note for index j. notes[]: in played order (PLAYED uses it as is; the
 * others sort). rng: state for RANDOM (advanced). Returns -1 if none. */
int arp_note(const int8_t *notes, int n, int p, int range, int32_t j, uint32_t *rng);

/* EVOL on an arp (user 2026-12-04): the chords stay, notes inside the run
 * change. `note` is the run's note at place k of its round (the same k: the
 * same change every round); notes[n]: the chord. amount 0..100 in four
 * stages: GENTLE (a neighbouring chord tone), DEVELOP (passing scale tones),
 * WANDER (scale steps, octave flips), WILD (anywhere, leaps). A round's first
 * note stays while gentle / developing. Mirrored in src/lib/commit.mjs. */
int arp_evolve(int note, const int8_t *notes, int n, int32_t k, int amount, uint32_t seed, int root, uint16_t mask);
/* DRIFT (user 2026-12-04): place k's dice in round `round`. Each place takes
 * new dice every `span` rounds (100%: every round; 1%: every 17th), the places
 * staggered so a few change each round. drift 0: `seed` as is. */
uint32_t arp_drift_seed(uint32_t seed, int32_t k, int32_t round, int drift);

/* SHIZ on an arp (user 2026-12-04): rhythm and feel note by note, new each
 * round. Place k of a round of `per` notes, round `round`, at velocity `vel`.
 * Stages stack: FEEL (1-25%) accents, the round's first note loudest; 26-50%
 * ghosts and rests; 51-75% ratchets; 76-100% fills (the last round of every 4:
 * busier, octave jumps). Mirrored in src/lib/commit.mjs. */
typedef struct { int vel, skip, hits, oct; } arp_shiz_t;
void arp_shiz(int amount, uint32_t seed, int32_t k, int32_t per, int32_t round, int vel, arp_shiz_t *o);

/* Move a note `deg` steps through the scale (root 0-11, mask bit k = pitch
 * class root+k in the scale). Off-scale notes snap first. -1 if out of range. */
int scale_step(int note, int deg, int root, uint16_t mask);

/* arp_note plus Distance: cycle c moves by (c % steps) * dist scale steps. */
int arp_note_dist(const int8_t *notes, int n, int p, int range, int dist, int steps,
                  int root, uint16_t mask, int32_t j, uint32_t *rng);

#endif
