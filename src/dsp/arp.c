#include "arp.h"

static int clampi(int v, int lo, int hi) { return v < lo ? lo : (v > hi ? hi : v); }

int arp_cycle_len(int p, int m) {
    if (m <= 1) return 1;
    switch (p) {
    case ARP_UPDOWN: case ARP_DOWNUP: return 2 * m - 2;
    case ARP_PINKY: case ARP_THUMB:   return 2 * (m - 1);
    default:                          return m;
    }
}

/* index into the expanded list (0 = lowest) for place k of pattern p */
static int place(int p, int m, int32_t k, uint32_t *rng) {
    if (m <= 1) return 0;
    switch (p) {
    case ARP_DOWN:     return m - 1 - (int)(k % m);
    case ARP_UPDOWN:   { int q = (int)(k % (2 * m - 2)); return q < m ? q : 2 * m - 2 - q; }
    case ARP_DOWNUP:   { int q = (int)(k % (2 * m - 2)); return m - 1 - (q < m ? q : 2 * m - 2 - q); }
    case ARP_CONVERGE: { int q = (int)(k % m); return q % 2 == 0 ? q / 2 : m - 1 - q / 2; }
    case ARP_DIVERGE:  { int q = m - 1 - (int)(k % m); return q % 2 == 0 ? q / 2 : m - 1 - q / 2; }
    case ARP_PINKY:    { int q = (int)(k % (2 * (m - 1))); return q % 2 ? m - 1 : q / 2; }
    case ARP_THUMB:    { int q = (int)(k % (2 * (m - 1))); return q % 2 ? 1 + q / 2 : 0; }
    case ARP_RANDOM: {
        uint32_t x = *rng ? *rng : 0x9E3779B9u;
        x ^= x << 13; x ^= x >> 17; x ^= x << 5; *rng = x;
        return (int)(x % (uint32_t)m);
    }
    default:           return (int)(k % m);   /* UP, PLAYED */
    }
}

int arp_note(const int8_t *notes, int n, int p, int range, int32_t j, uint32_t *rng) {
    if (n <= 0 || j < 0) return -1;
    if (n > ARP_MAX_NOTES) n = ARP_MAX_NOTES;
    range = clampi(range, 1, ARP_MAX_RANGE);
    p = clampi(p, 0, ARP_PATTERNS - 1);
    int8_t base[ARP_MAX_NOTES];
    for (int i = 0; i < n; i++) base[i] = notes[i];
    if (p != ARP_PLAYED) {                          /* sort ascending (insertion: tiny n) */
        for (int i = 1; i < n; i++) {
            int8_t v = base[i]; int k = i - 1;
            while (k >= 0 && base[k] > v) { base[k + 1] = base[k]; k--; }
            base[k + 1] = v;
        }
    }
    int m = n * range;
    int idx = place(p, m, j, rng);
    int note = base[idx % n] + 12 * (idx / n);
    return note >= 0 && note <= 127 ? note : -1;
}

static int in_scale(int note, int root, uint16_t mask) {
    int pc = ((note - root) % 12 + 12) % 12;
    return (mask >> pc) & 1;
}

int scale_step(int note, int deg, int root, uint16_t mask) {
    if (!(mask & 0xFFF)) mask = 0xFFF;
    int dir = deg >= 0 ? 1 : -1, x = note;
    for (int k = 0; k < (deg < 0 ? -deg : deg); k++) {
        do { x += dir; } while (x >= 0 && x <= 127 && !in_scale(x, root, mask));
    }
    return x >= 0 && x <= 127 ? x : -1;
}

static uint32_t ev_hash(uint32_t a, uint32_t b, uint32_t c) {
    uint32_t h = a * 0x9E3779B1u ^ (b + 0x7F4A7C15u) * 0x85EBCA6Bu ^ (c + 0x165667B1u) * 0xC2B2AE35u;
    h ^= h >> 15; h *= 0x2C1B3C6Du; h ^= h >> 12; h *= 0x297A2D39u; h ^= h >> 15;
    return h;
}

int arp_evolve(int note, const int8_t *notes, int n, int32_t k, int amount, uint32_t seed, int root, uint16_t mask) {
    if (amount <= 0 || note < 0 || n <= 0 || k < 0) return note;
    const int stage = amount <= 25 ? 0 : amount <= 50 ? 1 : amount <= 75 ? 2 : 3;
    if (k == 0 && stage < 2) return note;                       /* the round's first note stays */
    if ((int)(ev_hash(seed, (uint32_t)k, 1u) % 100u) >= 10 + amount * 6 / 10) return note;   /* 10% .. 70% of the notes */
    const uint32_t h = ev_hash(seed, (uint32_t)k, 2u);
    const int dir = (h & 1u) ? 1 : -1;
    int out = note;
    switch (stage) {
    case 0: {                                                   /* GENTLE: the nearest other chord tone that way, within a 5th */
        int best = -1;
        if (n > ARP_MAX_NOTES) n = ARP_MAX_NOTES;
        for (int i = 0; i < n; i++)
            for (int o = -10; o <= 10; o++) {
                const int c = notes[i] + 12 * o;
                if (c < 0 || c > 127 || (dir > 0 ? c <= note : c >= note) || (c - note) * dir > 7) continue;
                if (best < 0 || (c - note) * dir < (best - note) * dir) best = c;
            }
        if (best >= 0) out = best;
        break;
    }
    case 1: out = scale_step(note, dir * (1 + (int)((h >> 1) % 2u)), root, mask); break;   /* DEVELOP: 1-2 scale steps */
    case 2:                                                     /* WANDER: an octave flip, or 1-4 scale steps */
        out = (h >> 3) % 3u == 0 ? note + 12 * dir : scale_step(note, dir * (1 + (int)((h >> 1) % 4u)), root, mask);
        break;
    default:                                                    /* WILD: 1-7 scale steps, often an octave further */
        out = scale_step(note, dir * (1 + (int)((h >> 1) % 7u)), root, mask);
        if (out >= 0 && (h >> 4) % 3u == 0) out += (h & 2u) ? 12 : -12;
        break;
    }
    return out >= 0 && out <= 127 ? out : note;
}

uint32_t arp_drift_seed(uint32_t seed, int32_t k, int32_t round, int drift) {
    if (drift <= 0 || k < 0 || round < 0) return seed;
    if (drift > 100) drift = 100;
    const int32_t span = 1 + (100 - drift) * 16 / 100;
    const int32_t phase = (int32_t)(ev_hash(seed, (uint32_t)k, 9u) % (uint32_t)span);
    const uint32_t epoch = (uint32_t)((round + phase) / span);
    return seed + epoch * 0x9E3779B1u;
}

static int ev_roll(uint32_t seed, int32_t k, int32_t round, uint32_t salt) {   /* 0..999, new each round */
    return (int)(ev_hash(seed ^ ((uint32_t)round * 0x85EBCA6Bu), (uint32_t)k, salt) % 1000u);
}
static float ev_stage(int amount, int lo) {                  /* 0..1 across its quarter */
    const float x = (float)(amount - lo) / 25.0f;
    return x < 0.0f ? 0.0f : x > 1.0f ? 1.0f : x;
}

void arp_shiz(int amount, uint32_t seed, int32_t k, int32_t per, int32_t round, int vel, arp_shiz_t *o) {
    o->vel = vel; o->skip = 0; o->hits = 1; o->oct = 0;
    if (amount <= 0 || k < 0) return;
    if (per < 1) per = 1;
    const float feel = ev_stage(amount, 0), ghost = ev_stage(amount, 25), rat = ev_stage(amount, 50), fill = ev_stage(amount, 75);
    /* FEEL: the round's first note on top, its middle a little up, the rest under (by a little more or less each round) */
    int v = vel;
    if (k == 0) v += (int)(22.0f * feel);
    else if (per >= 4 && k == per / 2) v += (int)(8.0f * feel);
    else v -= (int)((10 + ev_roll(seed, k, round, 3u) % 12) * feel);
    const int last4 = (round & 3) == 3;                       /* fills: the last round of every 4 */
    if (k != 0) {
        const int r = ev_roll(seed, k, round, 4u);
        if (r < (int)(300.0f * ghost)) v = v * 35 / 100;        /* a ghost */
        else if (r < (int)(420.0f * ghost)) o->skip = 1;        /* a rest */
    }
    if (!o->skip) {
        const int r = ev_roll(seed, k, round, 5u);
        const int p = (int)(250.0f * rat) + (last4 ? (int)(450.0f * fill) : 0);
        if (r < p) o->hits = last4 && fill > 0.0f && ev_roll(seed, k, round, 6u) < 400 ? 3 : 2;
        if (last4 && ev_roll(seed, k, round, 7u) < (int)(300.0f * fill)) o->oct = (ev_roll(seed, k, round, 8u) & 1) ? 1 : -1;
    }
    o->vel = v < 1 ? 1 : v > 127 ? 127 : v;
}

int arp_note_dist(const int8_t *notes, int n, int p, int range, int dist, int steps,
                  int root, uint16_t mask, int32_t j, uint32_t *rng) {
    int note = arp_note(notes, n, p, range, j, rng);
    if (note < 0 || dist == 0 || steps <= 1) return note;
    int m = (n > ARP_MAX_NOTES ? ARP_MAX_NOTES : n) * clampi(range, 1, ARP_MAX_RANGE);
    int32_t cycle = j / arp_cycle_len(p, m);
    return scale_step(note, (int)(cycle % steps) * dist, root, mask);
}
