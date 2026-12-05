/* Native tests for arp patterns and scale stepping. Build: scripts/test.sh */
#include <stdio.h>
#include "../../src/dsp/arp.h"

static int failures = 0;
#define CHECK(c) do { if (!(c)) { failures++; fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #c); } } while (0)

static int seq(int p, int range, int count, int *out) {
    const int8_t notes[3] = { 64, 60, 67 };          /* played E C G */
    uint32_t rng = 1;
    for (int j = 0; j < count; j++) out[j] = arp_note(notes, 3, p, range, j, &rng);
    return count;
}
static int eq(const int *a, const int *b, int n) { for (int i = 0; i < n; i++) if (a[i] != b[i]) return 0; return 1; }

int main(void) {
    int o[16];
    seq(ARP_UP, 1, 6, o);       { const int e[] = { 60, 64, 67, 60, 64, 67 }; CHECK(eq(o, e, 6)); }
    seq(ARP_DOWN, 1, 3, o);     { const int e[] = { 67, 64, 60 }; CHECK(eq(o, e, 3)); }
    seq(ARP_UPDOWN, 1, 6, o);   { const int e[] = { 60, 64, 67, 64, 60, 64 }; CHECK(eq(o, e, 6)); }
    seq(ARP_DOWNUP, 1, 5, o);   { const int e[] = { 67, 64, 60, 64, 67 }; CHECK(eq(o, e, 5)); }
    seq(ARP_UP, 2, 6, o);       { const int e[] = { 60, 64, 67, 72, 76, 79 }; CHECK(eq(o, e, 6)); }
    seq(ARP_CONVERGE, 2, 6, o); { const int e[] = { 60, 79, 64, 76, 67, 72 }; CHECK(eq(o, e, 6)); }
    seq(ARP_DIVERGE, 2, 6, o);  { const int e[] = { 72, 67, 76, 64, 79, 60 }; CHECK(eq(o, e, 6)); }
    seq(ARP_PINKY, 1, 4, o);    { const int e[] = { 60, 67, 64, 67 }; CHECK(eq(o, e, 4)); }
    seq(ARP_THUMB, 1, 4, o);    { const int e[] = { 60, 64, 60, 67 }; CHECK(eq(o, e, 4)); }
    seq(ARP_PLAYED, 1, 4, o);   { const int e[] = { 64, 60, 67, 64 }; CHECK(eq(o, e, 4)); }
    seq(ARP_RANDOM, 1, 16, o);
    for (int j = 0; j < 16; j++) CHECK(o[j] == 60 || o[j] == 64 || o[j] == 67);
    CHECK(arp_cycle_len(ARP_UPDOWN, 3) == 4 && arp_cycle_len(ARP_UP, 6) == 6 && arp_cycle_len(ARP_PINKY, 1) == 1);

    /* scale stepping: C major mask (C D E F G A B) */
    const uint16_t MAJ = (1 << 0) | (1 << 2) | (1 << 4) | (1 << 5) | (1 << 7) | (1 << 9) | (1 << 11);
    CHECK(scale_step(60, 1, 0, MAJ) == 62 && scale_step(64, 1, 0, MAJ) == 65 && scale_step(60, -1, 0, MAJ) == 59);
    CHECK(scale_step(61, 1, 0, MAJ) == 62);           /* off-scale snaps */
    CHECK(scale_step(127, 1, 0, MAJ) == -1);

    /* distance: Up over C E G, +2 scale steps per cycle, 3 cycles then back */
    const int8_t ceg[3] = { 60, 64, 67 };
    uint32_t r = 1; int d[12];
    for (int j = 0; j < 12; j++) d[j] = arp_note_dist(ceg, 3, ARP_UP, 1, 2, 3, 0, MAJ, j, &r);
    { const int e[] = { 60, 64, 67, 64, 67, 71, 67, 71, 74, 60, 64, 67 }; CHECK(eq(d, e, 12)); }
    CHECK(arp_note(ceg, 0, ARP_UP, 1, 0, &r) == -1);

    /* EVOL inside the run: 0 = as is; gentle keeps the round's first note and
     * only ever lands on chord tones; every stage stays in the scale; the same k
     * gives the same note (the same change every round); more amount, more change. */
    {
        int changed_g = 0, changed_w = 0;
        for (int k = 0; k < 64; k++) {
            const int in = ceg[k % 3] + 12 * ((k / 3) % 2);
            CHECK(arp_evolve(in, ceg, 3, k, 0, 7u, 0, MAJ) == in);
            const int g = arp_evolve(in, ceg, 3, k, 20, 7u, 0, MAJ);
            const int pc = g % 12;
            CHECK(pc == 0 || pc == 4 || pc == 7);                    /* a chord tone */
            CHECK(g - in <= 7 && in - g <= 7);
            if (k == 0) CHECK(g == in);
            if (g != in) changed_g++;
            const int w = arp_evolve(in, ceg, 3, k, 100, 7u, 0, MAJ);
            CHECK(w >= 0 && w <= 127 && ((MAJ >> (w % 12)) & 1));   /* in the key */
            CHECK(w == arp_evolve(in, ceg, 3, k, 100, 7u, 0, MAJ));  /* repeatable */
            if (w != in) changed_w++;
        }
        CHECK(changed_g > 3 && changed_g < 24);
        CHECK(changed_w > changed_g && changed_w > 30);
    }

    /* SHIZ inside the run: 0 = as is; it changes round to round; rests / ratchets only from their stages */
    {
        arp_shiz_t o; int diff = 0, rests_low = 0, rats_low = 0, rests_hi = 0, rats_hi = 0;
        arp_shiz(0, 9u, 3, 8, 2, 90, &o); CHECK(o.vel == 90 && !o.skip && o.hits == 1 && !o.oct);
        for (int r = 0; r < 16; r++) for (int k = 0; k < 8; k++) {
            arp_shiz_t x, y;
            arp_shiz(20, 9u, k, 8, r, 90, &x); rests_low += x.skip; rats_low += x.hits > 1;
            if (k == 0) CHECK(x.vel > 90);                       /* the round's first note: accented */
            arp_shiz(90, 9u, k, 8, r, 90, &y); rests_hi += y.skip; rats_hi += y.hits > 1;
            arp_shiz_t z; arp_shiz(90, 9u, k, 8, r + 1, 90, &z);
            if (z.vel != y.vel || z.skip != y.skip || z.hits != y.hits) diff++;
        }
        CHECK(rests_low == 0 && rats_low == 0);
        CHECK(rests_hi > 0 && rats_hi > 0 && diff > 20);
    }

    if (failures) { fprintf(stderr, "%d failure(s)\n", failures); return 1; }
    printf("arp tests: all passed\n");
    return 0;
}
