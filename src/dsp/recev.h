/*
 * Recorded / captured note events, DSP -> UI. Mirror of src/lib/recev.mjs:
 * change both together (tests/recev.test.mjs and tests/c/test_plugin.c check
 * the same vector on each side).
 *
 *   a = track << 24 | step << 16 | (nudge + 12) << 8 | len32
 *       track 0-15, step 0-63, nudge -12..12 (24ths of a step), len32 1-128
 *   b = chord << 16 | grow << 15 | note << 8 | joins << 7 | vel
 *       chord 0-255: notes played together share it (Replace swaps a step
 *       only for a different chord; events come on release, in any order)
 *       grow: a stopped Capture (the loop grows to fit)
 *       note 0-127, joins: joins the chord of the note before it, vel 0-127
 */
#ifndef SEQUE_RECEV_H
#define SEQUE_RECEV_H

#include <stdint.h>

static inline uint32_t recev_a(int track, int step, int nudge, int len32) {
    return ((uint32_t)(track & 15) << 24) | ((uint32_t)(step & 255) << 16)
         | ((uint32_t)((nudge + 12) & 31) << 8) | (uint32_t)(len32 & 255);
}
static inline uint32_t recev_b(int chord, int grow, int note, int joins, int vel) {
    return ((uint32_t)(chord & 255) << 16) | (grow ? 0x8000u : 0u) | ((uint32_t)(note & 127) << 8)
         | (joins ? 0x80u : 0u) | (uint32_t)(vel & 127);
}

#endif
