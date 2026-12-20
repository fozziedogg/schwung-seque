#include "buscomp.h"

#include <math.h>
#include <string.h>

void bc_init(buscomp_t *b, float sr) {
    memset(b, 0, sizeof *b);
    b->lim_g = 1.0f;
    b->lim_rel = 1.0f - expf(-1000.0f / (80.0f * sr));
    b->hold = b->wmin = 1.0f; b->hsum = BC_LA;
    for (int i = 0; i < BC_LA; i++) b->need[i] = b->held[i] = 1.0f;
}

void bc_process(buscomp_t *b, float *lr, int frames) {
    for (int i = 0; i < frames; i++) {
        const float yl = lr[2 * i], yr = lr[2 * i + 1];
        /* the limiter: each sample's need; the lowest of those coming (released over 80 ms), averaged
         * over the lookahead: a straight ramp that is there exactly when the peak comes out */
        float pk = fabsf(yl) > fabsf(yr) ? fabsf(yl) : fabsf(yr);
        float ol = b->dl[2 * b->pos], or_ = b->dl[2 * b->pos + 1];
        b->dl[2 * b->pos] = yl; b->dl[2 * b->pos + 1] = yr;
        const float nd = pk > BC_CEIL ? BC_CEIL / pk : 1.0f;
        b->need[b->pos] = nd;
        if (nd <= b->wmin) { b->wmin = nd; b->wage = 0; }     /* the window's lowest, kept running */
        else if (++b->wage >= BC_LA) {                        /* (it left the window: look again, rarely) */
            b->wmin = 1.0f; b->wage = 0;
            for (int k = 0; k < BC_LA; k++) {
                int age = (b->pos - k + BC_LA) % BC_LA;
                if (b->need[k] < b->wmin || (b->need[k] == b->wmin && age < b->wage)) { b->wmin = b->need[k]; b->wage = age; }
            }
        }
        const float m = b->wmin;
        b->hold = m < b->hold ? m : b->hold + (m - b->hold) * b->lim_rel;
        b->hsum += b->hold - b->held[b->pos];
        b->held[b->pos] = b->hold;
        if (++b->pos >= BC_LA) b->pos = 0;
        if (++b->nsum >= 4096) {                              /* (the running sum, refreshed now and then) */
            b->nsum = 0; b->hsum = 0.0f;
            for (int k = 0; k < BC_LA; k++) b->hsum += b->held[k];
        }
        b->lim_g = b->hsum * (1.0f / BC_LA);
        float g = b->lim_g, op = fabsf(ol) > fabsf(or_) ? fabsf(ol) : fabsf(or_);
        if (op * g > BC_CEIL) g = BC_CEIL / op;               /* (never past it: rounding) */
        lr[2 * i] = ol * g; lr[2 * i + 1] = or_ * g;
    }
}
