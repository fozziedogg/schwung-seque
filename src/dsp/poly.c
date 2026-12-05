#include "poly.h"

static long gcdl(long a, long b) { while (b) { long t = a % b; a = b; b = t; } return a; }
static long lcml(long a, long b) { return a / gcdl(a, b) * b; }

int poly_fires(const int div[POLY_RHYTHMS], const int route[POLY_RHYTHMS], long tick) {
    int bits = 0;
    if (tick < 0) return 0;
    for (int k = 0; k < POLY_RHYTHMS; k++) {
        const int d = div[k] < 1 ? 1 : div[k];
        if (route[k] && tick % d == 0) bits |= route[k] & 3;
    }
    return bits;
}

long poly_cycle_ticks(const int div[POLY_RHYTHMS], const int route[POLY_RHYTHMS], long cap) {
    long t = 1;
    for (int k = 0; k < POLY_RHYTHMS; k++) if (route[k]) t = lcml(t, div[k] < 1 ? 1 : div[k]);
    long cycle = t;
    for (int s = 0; s < 2; s++) {
        long adv = 0;
        for (long i = 0; i < t; i++) if (poly_fires(div, route, i) & (1 << s)) adv++;
        if (adv) cycle = lcml(cycle, t * (POLY_STEPS / gcdl(adv, POLY_STEPS)));
        if (cycle > cap) return cap;
    }
    return cycle;
}
