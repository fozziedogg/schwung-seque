#include "euclid.h"

static int clampi(int v, int lo, int hi) { return v < lo ? lo : (v > hi ? hi : v); }

/* Bjorklund, as src/lib/euclid.mjs: groups of [1] and [0] joined pairwise
 * until one kind is left (the long gap last): E(3,8) = x..x..x. */
uint64_t euc_pattern(int hits, int steps, int rot) {
    steps = clampi(steps, 1, EUC_MAX_STEPS);
    hits = clampi(hits, 0, steps);
    if (!hits) return 0;
    /* groups as (bits, length), at most EUC_MAX_STEPS of each */
    uint64_t ab[EUC_MAX_STEPS], bb[EUC_MAX_STEPS];
    int al[EUC_MAX_STEPS], bl[EUC_MAX_STEPS];
    int na = hits, nb = steps - hits;
    for (int i = 0; i < na; i++) { ab[i] = 1; al[i] = 1; }
    for (int i = 0; i < nb; i++) { bb[i] = 0; bl[i] = 1; }
    while (nb > 1) {
        const int m = na < nb ? na : nb;
        uint64_t jb[EUC_MAX_STEPS]; int jl[EUC_MAX_STEPS];
        for (int i = 0; i < m; i++) { jb[i] = ab[i] | (bb[i] << al[i]); jl[i] = al[i] + bl[i]; }
        uint64_t rb[EUC_MAX_STEPS]; int rl[EUC_MAX_STEPS], nr = 0;
        if (na > m) for (int i = m; i < na; i++) { rb[nr] = ab[i]; rl[nr] = al[i]; nr++; }
        else for (int i = m; i < nb; i++) { rb[nr] = bb[i]; rl[nr] = bl[i]; nr++; }
        for (int i = 0; i < m; i++) { ab[i] = jb[i]; al[i] = jl[i]; }
        na = m;
        for (int i = 0; i < nr; i++) { bb[i] = rb[i]; bl[i] = rl[i]; }
        nb = nr;
    }
    uint64_t p = 0; int at = 0;
    for (int i = 0; i < na; i++) { p |= ab[i] << at; at += al[i]; }
    for (int i = 0; i < nb; i++) { p |= bb[i] << at; at += bl[i]; }
    /* rotate right by rot: step i takes the bit from step i - rot */
    const int k = ((rot % steps) + steps) % steps;
    const uint64_t full = steps == 64 ? ~0ull : ((1ull << steps) - 1);
    if (k) p = ((p << k) | (p >> (steps - k))) & full;
    return p;
}

int euc_combine(int op, int a, int b) {
    switch (op) {
    case EUC_XOR:     return a != b ? (a ? 1 : 2) : 0;
    case EUC_AND:     return a && b ? 3 : 0;
    case EUC_SUB:     return a && !b ? 1 : 0;
    case EUC_A_FIRST: return a ? 1 : (b ? 2 : 0);
    case EUC_B_FIRST: return b ? 2 : (a ? 1 : 0);
    case EUC_ACC:     return a ? 1 : 0;                   /* B only accents A (the engine adds the accent) */
    default:          return (a ? 1 : 0) | (b ? 2 : 0);   /* OR: each plays */
    }
}
