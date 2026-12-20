/* The Moonos' bus: the lookahead limiter (src/dsp/buscomp.c) */
#include <math.h>
#include <stdio.h>
#include <string.h>
#include "../../src/dsp/buscomp.h"

static int fails;
#define CHECK(c, ...) do { if (!(c)) { printf("FAIL: "); printf(__VA_ARGS__); printf("\n"); fails++; } } while (0)
#define SR 44100
#define N (SR * 3)
static float in[2 * N], out[2 * N];

static void run(buscomp_t *b) { memcpy(out, in, sizeof in); for (int i = 0; i < N; i += 128) bc_process(b, out + 2 * i, N - i < 128 ? N - i : 128); }
static void tone(float hz, float amp, int from, int to) {
    for (int i = from; i < to && i < N; i++) { float x = amp * sinf(2 * 3.14159265f * hz * i / SR); in[2 * i] = x; in[2 * i + 1] = 0.8f * x; }
}

int main(void) {
    static buscomp_t b;

    /* under the ceiling: the sound as it came, 1.5 ms later */
    memset(in, 0, sizeof in); tone(220, 0.8f, 0, N);
    bc_init(&b, SR); run(&b);
    int same = 1;
    for (int i = BC_LA; i < N; i++) if (out[2 * i] != in[2 * (i - BC_LA)] || out[2 * i + 1] != in[2 * (i - BC_LA) + 1]) { same = 0; break; }
    CHECK(same, "under the ceiling: untouched but for the lookahead");

    /* over the ceiling: never past it, and the gain eases (no step: the first limiter's click) */
    memset(in, 0, sizeof in); tone(110, 0.5f, 0, SR); tone(110, 1.6f, SR, 2 * SR); tone(110, 0.5f, 2 * SR, N);
    bc_init(&b, SR); run(&b);
    float top = 0, step = 0, prev = -1;
    for (int i = BC_LA; i < N; i++) {
        float x = in[2 * (i - BC_LA)], y = out[2 * i];
        if (fabsf(y) > top) top = fabsf(y);
        if (fabsf(x) > 0.01f) { float g = y / x; if (prev >= 0 && fabsf(g - prev) > step) step = fabsf(g - prev); prev = g; }
        else prev = -1;                                   /* (next to sample only) */
    }
    CHECK(top <= BC_CEIL + 1e-6f, "never past the ceiling (peak %.4f)", top);
    CHECK(step < 0.02f, "the gain eases, never steps (largest change a sample %.4f)", step);

    if (fails) { printf("%d FAILED\n", fails); return 1; }
    printf("buscomp tests: all passed\n");
    return 0;
}
