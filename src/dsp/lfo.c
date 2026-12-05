#include "lfo.h"
#include <math.h>
#ifndef M_PI
#define M_PI 3.14159265358979323846
#endif

static float rnd(uint32_t *x) {               /* xorshift32 -> -1..1 */
    uint32_t v = *x ? *x : 1u;
    v ^= v << 13; v ^= v >> 17; v ^= v << 5;
    *x = v;
    return (float)(v % 20001u) / 10000.0f - 1.0f;
}

void lfo_init(lfo_t *l, uint32_t seed) {
    *l = (lfo_t){ 0 };
    l->shape = LFO_SINE; l->dest = LFO_VELO; l->depth = 50; l->sync = 1; l->rate = 96 * 4; l->retrig = LFO_RT_FREE;
    l->cc = 74; l->cc_ch = -1; l->cc_last = -1; l->cc_base = 64;
    l->rng = seed * 2654435761u + 1u;
    l->a = rnd(&l->rng); l->b = rnd(&l->rng);
}

float lfo_shape(int shape, double ph, float a, float b) {
    ph -= floor(ph);
    switch (shape) {
    case LFO_SINE:      return (float)sin(2.0 * M_PI * ph);
    case LFO_TRI:       return (float)(ph < 0.25 ? 4.0 * ph : ph < 0.75 ? 2.0 - 4.0 * ph : 4.0 * ph - 4.0);
    case LFO_RAMP_UP:   return (float)(2.0 * ph - 1.0);
    case LFO_RAMP_DOWN: return (float)(1.0 - 2.0 * ph);
    case LFO_SQUARE:    return ph < 0.5 ? 1.0f : -1.0f;
    case LFO_SH:        return b;
    case LFO_SMOOTH:    return a + (b - a) * (float)((1.0 - cos(M_PI * ph)) * 0.5);
    default:            return 0.0f;
    }
}

void lfo_advance(lfo_t *l, double cycles) {
    if (cycles <= 0) return;
    l->phase += cycles;
    while (l->phase >= 1.0) { l->phase -= 1.0; l->a = l->b; l->b = rnd(&l->rng); }
}

float lfo_now(const lfo_t *l) {
    if (!l->on || !l->depth) return 0.0f;
    float v = lfo_shape(l->shape, l->phase, l->a, l->b);
    if (l->uni) v = (v + 1.0f) * 0.5f;
    return v * (float)l->depth / 100.0f;
}

void lfo_restart(lfo_t *l) { l->phase = 0.0; }

int lfo_cc_value(const lfo_t *l) {
    const float v = lfo_now(l);
    int x = l->cc_base + (int)lroundf(v * (l->uni ? 127.0f : 63.0f));   /* full depth: the whole range one way / half each way */
    return x < 0 ? 0 : x > 127 ? 127 : x;
}
