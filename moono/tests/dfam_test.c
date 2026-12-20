/* The DFAM engine (dsp/dfam.c): the sequencer's clocks, the patch bay's rules, stability */
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "../dsp/dfam.h"

static int fails;
#define CHECK(c, ...) do { if (!(c)) { printf("FAIL: "); printf(__VA_ARGS__); printf("\n"); fails++; } } while (0)
#define SR 44100.0f

/* run one sample at a time, noting where the step changes (sample, step) */
static int steps_at(dfam_t *d, float bpm, int n, int *at, int *st, int max) {
    int k = 0, prev = d->step; float x;
    for (int i = 0; i < n; i++) {
        dfam_process(d, bpm, i * bpm / 60.0 / SR, 1, &x, 1);
        if (d->step != prev || (i == 0)) { if (k < max) { at[k] = i; st[k] = d->step; k++; } prev = d->step; }
    }
    return k;
}

int main(void) {
    static dfam_t d;
    int at[64], st[64];

    /* Sync, 1/16 at 120: a step every 5512.5 samples, 1..8 from the song's start */
    dfam_init(&d, SR, 1);
    int k = steps_at(&d, 120.0f, 44100 + 200, at, st, 64);
    int ok = k >= 9;
    for (int i = 0; i < 9 && ok; i++) ok = st[i] == i % 8 && abs(at[i] - (int)ceil(i * 5512.5)) <= 1;
    CHECK(ok, "Sync 1/16: steps 1-8 on the grid (%d changes; 2nd at %d)", k, k > 1 ? at[1] : -1);

    /* Sync follows the host's swing (seque's, dfam_feel): 75 % = each pair's second step at 3/4 of the pair;
     * the DFAM's own SWING knob is Free's only */
    dfam_init(&d, SR, 1);
    d.p[DF_SWING] = 1.0f;                                       /* (not Sync's) */
    k = steps_at(&d, 120.0f, 44100 + 200, at, st, 64);
    CHECK(k >= 3 && abs(at[1] - (int)ceil(5512.5)) <= 1, "Sync: the DFAM's SWING knob leaves it straight (%d)", at[1]);
    dfam_init(&d, SR, 1);
    dfam_feel(&d, 75, 0, 0, 16, NULL, NULL);
    k = steps_at(&d, 120.0f, 44100 + 200, at, st, 64);
    CHECK(k >= 9 && abs(at[1] - (int)ceil(1.5 * 5512.5)) <= 1 && abs(at[2] - 11025) <= 1 && abs(at[3] - (int)ceil(3.5 * 5512.5)) <= 1,
          "Sync, the host's swing 75%%: steps at 0, 1.5, 2, 3.5 sixteenths (%d %d %d)", at[1], at[2], at[3]);
    /* a GROOVE: 16th 2 a quarter of a 16th late (6 / 24) and accented, 16th 4 a quarter early, at amount 100 */
    {   int8_t nud[32] = { 0, 6, 0, -6 }, vel[32] = { 0, 30 };
        dfam_init(&d, SR, 1);
        dfam_feel(&d, 50, 1, 100, 4, nud, vel);
        k = steps_at(&d, 120.0f, 44100 + 200, at, st, 64);
        CHECK(k >= 5 && abs(at[1] - (int)ceil(1.25 * 5512.5)) <= 1 && abs(at[3] - (int)ceil(2.75 * 5512.5)) <= 1,
              "Sync, a GROOVE: 16th 2 late, 16th 4 early (%d %d)", at[1], at[3]); }

    /* swing, Free: steps 1, 3 .. long, 2, 4 .. short (75 / 25 of a pair) */
    dfam_init(&d, SR, 1);
    d.p[DF_CLOCK] = 1; d.p[DF_TEMPO] = 0.5f; d.p[DF_SWING] = 1.0f;
    k = steps_at(&d, 120.0f, 44100 * 2, at, st, 64);
    {   const float a = at[2] - at[1], b = at[3] - at[2];
        CHECK(k >= 4 && fabsf((st[1] & 1 ? b / a : a / b) - 3.0f) < 0.05f, "Free swing 100%%: long / short = 3 (%.2f)", a / b); }

    /* Free, its SWING at 0: the host's swing (75 %: long / short = 3), or its GROOVE, each 16th a step whatever its tempo
     * (user 2026-12-18); its own SWING up: that; at audio rate: straight */
    dfam_init(&d, SR, 1);
    d.p[DF_CLOCK] = 1; d.p[DF_TEMPO] = 0.3f; dfam_feel(&d, 75, 0, 0, 16, NULL, NULL);
    k = steps_at(&d, 120.0f, 44100 * 4, at, st, 64);
    {   const float a = at[3] - at[2], b = at[2] - at[1];
        CHECK(k >= 4 && fabsf((st[1] & 1 ? a / b : b / a) - 3.0f) < 0.05f, "Free, the host's swing 75%%: long / short = 3 (%.2f)", b / a); }
    {   const float two = at[3] - at[1];
        dfam_init(&d, SR, 1); d.p[DF_CLOCK] = 1; d.p[DF_TEMPO] = 0.3f;
        k = steps_at(&d, 120.0f, 44100 * 4, at, st, 64);
        CHECK(k >= 4 && abs(at[3] - at[1] - (int)two) <= 3 && abs((at[2] - at[1]) - (at[3] - at[2])) <= 1, "Free: the tempo as it was under it, straight without it"); }
    {   int8_t nud[32] = { 0, 6, 0, -6 }, vel[32] = { 0, 30 };
        const float s = (at[3] - at[1]) / 2.0f;
        dfam_init(&d, SR, 1); d.p[DF_CLOCK] = 1; d.p[DF_TEMPO] = 0.3f; dfam_feel(&d, 50, 1, 100, 4, nud, vel);
        k = steps_at(&d, 120.0f, 44100 * 4, at, st, 64);
        const int o = at[1] < s / 2 ? 1 : 0;                        /* (the start's own change of step, or not) */
        CHECK(k >= 6 && fabsf((at[o + 1] - at[o]) / s - 1.25f) < 0.01f && fabsf((at[o + 2] - at[o + 1]) / s - 0.75f) < 0.01f
                  && fabsf((at[o + 3] - at[o + 2]) / s - 0.75f) < 0.01f && fabsf((at[o + 4] - at[o + 3]) / s - 1.25f) < 0.01f,
              "Free, a GROOVE: 16th 2 late, 16th 4 early (%d %d %d %d)", at[o + 1] - at[o], at[o + 2] - at[o + 1], at[o + 3] - at[o + 2], at[o + 4] - at[o + 3]); }
    dfam_init(&d, SR, 1);
    d.p[DF_CLOCK] = 1; d.p[DF_TEMPO] = 0.7f; dfam_feel(&d, 75, 0, 0, 16, NULL, NULL);
    k = steps_at(&d, 120.0f, 4410, at, st, 64);
    CHECK(k >= 4 && abs((at[2] - at[1]) - (at[3] - at[2])) <= 1, "Free at audio rate: straight (%d %d)", at[2] - at[1], at[3] - at[2]);

    /* Locked, VELOCITY -> TEMPO: a loud step (5 V, 1 V/oct) goes by 32x faster; the 8 fill the loop (2 beats) */
    dfam_init(&d, SR, 1);
    d.p[DF_CLOCK] = 2; d.p[DF_LOOP] = 1;
    for (int s = 0; s < 8; s++) dfam_set_step(&d, s, -1, s % 2 ? 1.0f : 0.0f);
    dfam_patch(&d, DFO_VEL, DFI_TEMPO);
    k = steps_at(&d, 120.0f, 44100 * 2, at, st, 64);
    const float l0 = at[1] - at[0], l1 = at[2] - at[1];
    CHECK(k >= 9 && fabsf(l0 / l1 - 32.0f) < 0.4f, "Locked: a quiet step 32x a loud one's length (%.2f)", l1 > 0 ? l0 / l1 : 0);
    CHECK(k >= 9 && abs(at[8] - 44100) <= 1, "Locked: step 1 again on the loop's downbeat (%d)", k >= 9 ? at[8] : -1);

    /* Free: TEMPO 0.5 = 0.25 * 2^3.66 steps a second, whatever the song's tempo */
    dfam_init(&d, SR, 1);
    d.p[DF_CLOCK] = 1;
    k = steps_at(&d, 90.0f, 44100, at, st, 64);
    const float hz = 0.7f * exp2f(9.9658f * 0.5f);
    CHECK(k >= 4 && fabsf((at[3] - at[2]) - SR / hz) < 2.0f, "Free: %.2f steps a second (%d samples a step)", hz, k >= 4 ? at[3] - at[2] : -1);

    /* 1 -> 2 FM is linear: VCO 2's average pitch stays put to half way (bent in octaves it rose 13 %), and at full
     * rises only by what stops at 0 Hz (1.125 for a triangle; in octaves: 4.6) */
    {   int cyc[3];
        for (int m = 0; m < 3; m++) {
            dfam_init(&d, SR, 1);
            d.p[DF_FM] = 0.5f * m; d.p[DF_VCO1_EG] = d.p[DF_VCO2_EG] = 0.5f; d.p[DF_SEQ_PMOD] = 0; d.p[DF_SYNC] = 0;
            d.p[DF_VCO1_WAVE] = 0; d.p[DF_VCO1_FREQ] = 0.37f; d.p[DF_VCO2_FREQ] = 0.62f;
            float one, was = 0.0f; cyc[m] = 0;
            for (int i = 0; i < 2 * 44100; i++) {
                dfam_process(&d, 120.0f, i * 2.0 / SR, 1, &one, 1);
                if (d.ph2 < was - 0.5f) cyc[m]++;
                was = d.ph2;
            }
        }
        const float half = (float)cyc[1] / cyc[0], full = (float)cyc[2] / cyc[0];
        CHECK(fabsf(half - 1.0f) < 0.02f && fabsf(full - 1.125f) < 0.03f, "linear FM: VCO 2's average pitch x%.3f at half, x%.3f at full", half, full); }

    /* the EGs' fall: loud for longer, then gone, to exactly 0 (VCA DECAY 0.5: 0.77 s) */
    {   dfam_init(&d, SR, 1);
        d.p[DF_VCA_DECAY] = 0.5f;
        for (int s = 0; s < 8; s++) dfam_set_step(&d, s, 0.5f, s ? 0.0f : 0.5f);
        float one, half = 0, at = 0;
        for (int i = 0; i < 44100; i++) {
            dfam_process(&d, 120.0f, i * 2.0 / SR, 1, &one, 1);
            if (!d.eg_up[2] && half == 0.0f && i > 200 && d.e_vca <= 0.5f) half = i / SR;
            if (!d.eg_up[2] && at == 0.0f && i > 200 && d.e_vca == 0.0f) at = i / SR;
        }
        CHECK(fabsf(at - 0.77f) < 0.02f && half > 0.28f * at && half < 0.34f * at, "the EGs' fall: half at %.2f s, zero at %.2f s", half, at); }

    /* VCO DECAY: ~51 ms at the knob's bottom, as the DFAMs recorded; from ~0.3 up the old scale (0.4, a soft-ish hit: 0.39 s) */
    {   const float kn[2] = { 0.0f, 0.4f }, want[2] = { 0.051f, 0.39f };
        for (int m = 0; m < 2; m++) {
            dfam_init(&d, SR, 1); d.p[DF_VCO_DECAY] = kn[m];
            for (int s = 0; s < 8; s++) dfam_set_step(&d, s, 0.5f, 0.5f);
            dfam_hit(&d); float one, at = 0;
            for (int i = 0; i < 44100 && at == 0.0f; i++) { dfam_process(&d, 120.0f, 0.0, 0, &one, 1); if (i > 200 && d.e_vco == 0.0f) at = i / SR; }
            CHECK(fabsf(at - want[m]) < 0.06f * want[m], "VCO DECAY %.1f: the pitch down in %.3f s (%.3f)", kn[m], at, want[m]);
        } }

    /* NOISE LEVEL's cable: up, more noise than the knob alone can; below 0 V, the knob turned down */
    {   float lv[3];
        for (int m = 0; m < 3; m++) {
            dfam_init(&d, SR, 1);
            d.p[DF_VCO1_LVL] = 0; d.p[DF_NOISE_LVL] = 0.4f; d.p[DF_SEQ_PMOD] = 0; d.p[DF_RANGE] = 1.0f; d.p[DF_CUTOFF] = 0.8f; d.p[DF_VOLUME] = 0.3f;
            for (int s = 0; s < 8; s++) dfam_set_step(&d, s, m == 0 ? 0.0f : 1.0f, 1.0f);
            if (m != 1) dfam_patch(&d, DFO_PITCH, DFI_NOISE);
            float one; lv[m] = 0;
            for (int i = 0; i < 22050; i++) { dfam_process(&d, 120.0f, i * 2.0 / SR, 1, &one, 1); lv[m] += one * one; }
        }
        CHECK(lv[0] < 1e-3f * lv[1] && lv[2] > 10.0f * lv[1], "NOISE LEVEL's cable: -5 V none, +5 V far more (%.1e, %.1e, %.1e)", lv[0], lv[1], lv[2]); }

    /* RESONANCE sings by itself past 3:00 (0.8), not before: no oscillators, a ping, still there a second on */
    {   float lv[2];
        for (int m = 0; m < 2; m++) {
            dfam_init(&d, SR, 1);
            d.p[DF_VCO1_LVL] = 0; d.p[DF_RES] = m ? 0.92f : 0.6f; d.p[DF_CUTOFF] = 0.4f; d.p[DF_VCA_DECAY] = 0.9f; d.p[DF_VCF_DECAY] = 0.1f;
            for (int s = 0; s < 8; s++) dfam_set_step(&d, s, 0.5f, s ? 0.0f : 1.0f);
            float one; lv[m] = 0;
            for (int i = 0; i < 80000; i++) { dfam_process(&d, 120.0f, i * 2.0 / SR, 1, &one, 1); if (i > 60000) lv[m] += one * one; }
        }
        CHECK(lv[1] > 1000.0f * lv[0] && lv[1] > 1.0f, "RES sings past 3:00, not at 1:00 (%.1e, %.1e)", lv[1], lv[0]); }

    /* a soft hit after a loud one still ringing leaves it ringing (user 2026-12-19: the real one's); after it has fallen
     * below, or was silenced, the soft hit plays at its own level. VELOCITY patched: the cable is the level, no jump */
    for (int cab = 0; cab < 2; cab++) {
        dfam_init(&d, SR, 1); if (cab) dfam_patch(&d, DFO_VEL, DFI_VEL);
        d.p[DF_VCA_ATTACK] = 1.0f; d.p[DF_VCA_DECAY] = 0.8f; d.p[DF_VCF_DECAY] = 0.7f;
        for (int s = 0; s < 8; s++) dfam_set_step(&d, s, 0.5f, (s & 1) ? 0.1f : 1.0f);
        float one, was[22] = { 0 }, fall = 0.0f, top = 0.0f, low = 1.0f;
        for (int i = 0; i < 88200; i++) {
            dfam_process(&d, 120.0f, i * 2.0 / SR, 1, &one, 1);
            if (i > 11025) { fall = fmaxf(fall, was[i % 22] - d.amp_s); low = fminf(low, d.amp_s); }
            was[i % 22] = d.amp_s; top = fmaxf(top, d.amp_s);
        }
        CHECK(fall < 0.03f && top > 0.8f, "slow attack: no jump from loud to soft (%.3f in 0.5 ms, top %.2f)", fall, top);
        CHECK(cab ? low < 0.2f : low > 0.6f, "a soft hit %s (lowest %.2f)", cab ? "by the cable: its level" : "lets a loud one ring on", low);
    }
    for (int kill = 0; kill < 2; kill++) {
        float one, top = 0.0f;
        dfam_init(&d, SR, 1); d.p[DF_VCA_DECAY] = kill ? 0.9f : 0.2f;
        for (int s = 0; s < 8; s++) dfam_set_step(&d, s, 0.5f, 1.0f);
        dfam_hit(&d);
        for (int i = 0; i < 44100; i++) dfam_process(&d, 120.0f, 0.0, 0, &one, 1);
        if (kill) { dfam_kill(&d); for (int i = 0; i < 4410; i++) dfam_process(&d, 120.0f, 0.0, 0, &one, 1); }
        for (int s = 0; s < 8; s++) dfam_set_step(&d, s, 0.5f, 0.2f);
        dfam_hit(&d);
        for (int i = 0; i < 4410; i++) { dfam_process(&d, 120.0f, 0.0, 0, &one, 1); top = fmaxf(top, d.amp_s); }
        CHECK(top > 0.15f && top < 0.25f, "a soft hit after %s: its own level (%.2f)", kill ? "a stop" : "the loud one has gone", top);
    }
    /* the noise is GRAIN: an octave of it loudest at 2 - 4 kHz, less below and above (user 2026-12-19) */
    {   float p[3] = { 0 };
        for (int b = 0; b < 3; b++) {
            dfam_init(&d, SR, 1); d.p[DF_NOISE_LVL] = 0.5f; d.p[DF_VCO1_LVL] = d.p[DF_VCO2_LVL] = 0.0f; d.p[DF_CUTOFF] = 1.0f; d.p[DF_VCF_EG] = 0.5f; d.p[DF_VCA_DECAY] = 1.0f;
            const float fc[3] = { 350.0f, 2800.0f, 11000.0f }, w = 2.0f * 3.14159265f * fc[b] / SR, al = sinf(w) / 2.8f;   /* an octave's band-pass */
            float one, x1 = 0, x2 = 0, y1 = 0, y2 = 0;
            dfam_hit(&d);
            for (int i = 0; i < 88200; i++) {
                dfam_process(&d, 120.0f, 0.0, 0, &one, 1);
                const float y = (al * (one - x2) + 2.0f * cosf(w) * y1 - (1.0f - al) * y2) / (1.0f + al);
                x2 = x1; x1 = one; y2 = y1; y1 = y; p[b] += y * y;
            }
        }
        CHECK(p[1] > 2.0f * p[0] && p[1] > 1.3f * p[2], "the noise: a hump at 2 - 4 kHz (%.1f, %.1f dB over 350 Hz, 11 kHz)", 10 * log10f(p[1] / p[0]), 10 * log10f(p[1] / p[2])); }
    /* the mixer's coupling: a low square droops across each half cycle */
    {   dfam_init(&d, SR, 1); d.p[DF_VCO1_WAVE] = 1.0f; d.p[DF_VCO1_FREQ] = 0.3f; d.p[DF_VCO1_EG] = 0.5f; d.p[DF_VCO1_LVL] = 0.5f;
        d.p[DF_NOISE_LVL] = d.p[DF_VCO2_LVL] = d.p[DF_RES] = d.p[DF_DRIVE] = 0.0f; d.p[DF_CUTOFF] = 1.0f; d.p[DF_VCF_EG] = 0.5f; d.p[DF_VCA_DECAY] = 1.0f;
        static float sq[22050]; dfam_hit(&d); dfam_process(&d, 120.0f, 0.0, 0, sq, 22050);
        float r = 0; int n = 0, z = 0;
        for (int i = 11025; i < 22050; i++) if ((sq[i - 1] < 0) != (sq[i] < 0)) {
            if (z && i - z > 200) { r += fabsf(sq[z + (i - z) * 9 / 10] / sq[z + (i - z) / 10]); n++; }
            z = i; }
        CHECK(n > 4 && r / n < 0.7f, "a low square droops: %.2f of its start by the end of a half cycle (%d of them)", n ? r / n : 0.0f, n); }
    /* the triangle's harmonics against its first, as the DFAM's: odd ones under a perfect triangle's, a quiet row of even ones */
    {   static float tr[44100]; const float want[5] = { -23.0f, -45.0f, -33.0f, -49.0f, -40.0f };   /* 3rd .. 7th */
        dfam_init(&d, SR, 1); d.p[DF_VCO1_WAVE] = 0.0f; d.p[DF_VCO1_FREQ] = 0.5f; d.p[DF_VCO1_EG] = 0.5f; d.p[DF_VCO1_LVL] = 1.0f; d.p[DF_VOLUME] = 0.2f;
        d.p[DF_NOISE_LVL] = d.p[DF_VCO2_LVL] = d.p[DF_RES] = d.p[DF_DRIVE] = 0.0f; d.p[DF_CUTOFF] = 1.0f; d.p[DF_VCF_EG] = 0.5f; d.p[DF_VCA_DECAY] = 1.0f;
        dfam_hit(&d); dfam_process(&d, 120.0f, 0.0, 0, tr, 44100);
        const double f0 = pow(2.0, 2.133 + 5.0); double a[8];
        for (int h = 1; h < 8; h++) { double p = 0, q = 0;
            for (int i = 0; i < 22050; i++) { const double w = 0.5 - 0.5 * cos(2.0 * M_PI * i / 22050), t = 2.0 * M_PI * h * f0 * i / SR; p += w * tr[i + 11025] * cos(t); q += w * tr[i + 11025] * sin(t); }
            a[h] = 20.0 * log10(sqrt(p * p + q * q) + 1e-12); }
        for (int h = 3; h < 8; h++) CHECK(fabs(a[h] - a[1] - want[h - 3]) < 2.5, "the triangle's harmonic %d: %.1f dB (the DFAM's %.0f)", h, a[h] - a[1], want[h - 3]); }
    /* hard sync, high: clean between VCO 1's harmonics (the restart's jump smoothed), either wave */
    for (int sq = 0; sq < 2; sq++) {
        static float sy[44100]; const double f0 = 1203.7; double on = 0, off = 0;
        dfam_init(&d, SR, 1); d.p[DF_SYNC] = 1.0f; d.p[DF_VCO2_WAVE] = (float)sq; d.p[DF_VCO1_LVL] = 0.0f; d.p[DF_VCO2_LVL] = 0.3f; d.p[DF_VOLUME] = 0.2f;
        d.p[DF_VCO1_EG] = d.p[DF_VCO2_EG] = d.p[DF_VCF_EG] = 0.5f; d.p[DF_VCO1_FREQ] = (float)((log2(f0) - 2.133) / 10.0); d.p[DF_VCO2_FREQ] = (float)((log2(f0 * 1.8) - 2.133) / 10.0);
        d.p[DF_NOISE_LVL] = d.p[DF_RES] = d.p[DF_DRIVE] = d.p[DF_FM] = 0.0f; d.p[DF_CUTOFF] = 1.0f; d.p[DF_VCA_DECAY] = 1.0f;
        dfam_hit(&d); dfam_process(&d, 120.0f, 0.0, 0, sy, 44100);
        for (int h = 2; h < 20; h++) { double p = 0, q = 0;             /* halves: odd h between the harmonics */
            for (int i = 0; i < 22050; i++) { const double a = 2.0 * M_PI * i / 22050, w = 0.35875 - 0.48829 * cos(a) + 0.14128 * cos(2 * a) - 0.01168 * cos(3 * a), t = M_PI * h * f0 * i / SR; p += w * sy[i + 11025] * cos(t); q += w * sy[i + 11025] * sin(t); }
            *(h & 1 ? &off : &on) += p * p + q * q; }
        const double db = 10.0 * log10(off / on + 1e-15);
        CHECK(db < -90.0, "hard sync, %s: %.0f dB between the harmonics", sq ? "square" : "triangle", db); }
    /* the LFO: one cycle a beat, synced; into VCO 1's pitch, +-5 V at full; a clock whatever its amount */
    {   float one, hi = -9, lo = 9; int up = 0; float was = 0;
        dfam_init(&d, SR, 1); d.p[DF_LFO_SYNC] = 1.0f; d.p[DF_LFO_RATE] = 4.5f / 11.0f;
        for (int i = 0; i < 88200; i++) { dfam_process(&d, 120.0f, i * 2.0 / SR, 1, &one, 1); hi = fmaxf(hi, d.lfo); lo = fminf(lo, d.lfo); up += was < 0 && d.lfo >= 0; was = d.lfo; }
        CHECK(hi > 0.99f && lo < -0.99f && up >= 3 && up <= 4, "the LFO, a cycle a beat (%.2f .. %.2f, %d in 4 beats)", lo, hi, up);
        dfam_patch(&d, DFO_LFO, DFI_ADV); d.p[DF_LFO_AMT] = 0.1f; int n = 0, st = d.step;
        for (int i = 0; i < 88200; i++) { dfam_process(&d, 120.0f, i * 2.0 / SR, 1, &one, 1); n += d.step != st; st = d.step; }
        CHECK(n == 4, "the LFO clocks the steps (%d in 4 beats)", n); }
    /* DRIVE by a cable: the loud steps driven; DELAY SEND: only what is sent */
    {   float one, out[2][2], snd[2] = { 0 };
        for (int m = 0; m < 2; m++) {
            dfam_init(&d, SR, 1); d.p[DF_VOLUME] = 0.3f; float sn = 0.0f; d.snd = &sn;
            dfam_patch(&d, DFO_VEL, m ? DFI_DRIVE : DFI_DLY); d.p[DF_SEQ_PMOD] = 0;
            for (int s = 0; s < 8; s++) dfam_set_step(&d, s, 0.5f, (s & 1) ? 0.0f : 1.0f);
            out[m][0] = out[m][1] = 0;
            for (int i = 0; i < 44100; i++) { dfam_process(&d, 120.0f, i * 2.0 / SR, 1, &one, 1); out[m][(i / 5513) & 1] += one * one; if (!m) snd[(i / 5513) & 1] += sn * sn; }
        }
        CHECK(out[1][0] > 1.5f * out[0][0], "VELOCITY > DRIVE: louder (%.2f, %.2f)", out[1][0], out[0][0]);
        CHECK(snd[0] > 1.0f && snd[1] < 0.02f * snd[0], "VELOCITY > DELAY SEND: the loud steps only (%.3f, %.3f)", snd[0], snd[1]); d.snd = NULL; }
    /* the delay's send (user 2026-12-19): Blend all of it; Send by MIX; a cable over MIX */
    {   float one, sn = 0, e[4][2] = { { 0 } };
        for (int m = 0; m < 4; m++) {                       /* Blend; Send, MIX 0.5; Send, MIX 0, velocity; Send, MIX 0.5, velocity */
            dfam_init(&d, SR, 1); d.p[DF_VOLUME] = 0.3f; d.p[DF_SEQ_PMOD] = 0; d.snd = &sn;
            dfam_send(&d, m > 0, m == 2 ? 0.0f : 0.5f);
            if (m > 1) dfam_patch(&d, DFO_VEL, DFI_DLY);
            for (int s = 0; s < 8; s++) dfam_set_step(&d, s, 0.5f, (s & 1) ? 0.2f : 1.0f);
            for (int i = 0; i < 44100; i++) { dfam_process(&d, 120.0f, i * 2.0 / SR, 1, &one, 1); if (i > 5513) e[m][(i / 5513) & 1] += sn * sn; }
        }
        d.snd = NULL;
        CHECK(fabsf(e[1][0] / e[0][0] - 0.25f) < 0.01f, "Send, MIX 0.5: half of it in (%.3f of the energy)", e[1][0] / e[0][0]);
        CHECK(e[2][0] > 0.5f * e[0][0] && e[2][1] < 0.1f * e[0][1], "Send, MIX 0, VELOCITY in: the loud ones (%.3f, %.3f)", e[2][0] / e[0][0], e[2][1] / e[0][1]);
        CHECK(e[3][1] > 1.5f * e[1][1] && e[3][0] > 1.5f * e[1][0], "the cable over MIX (%.3f, %.3f)", e[3][0] / e[0][0], e[3][1] / e[0][1]); }
    {   float one, sn = 0, g[2];                            /* (MIX full: the cable still heard, twice the level) */
        for (int c = 0; c < 2; c++) {
            dfam_init(&d, SR, 1); d.p[DF_VOLUME] = 0.3f; d.snd = &sn; dfam_send(&d, 1, 1.0f); if (c) dfam_patch(&d, DFO_VEL, DFI_DLY);
            for (int s = 0; s < 8; s++) dfam_set_step(&d, s, 0.5f, 1.0f);
            float a = 0, b = 0; for (int i = 0; i < 44100; i++) { dfam_process(&d, 120.0f, i * 2.0 / SR, 1, &one, 1); if (i > 5513) { a += one * one; b += sn * sn; } }
            g[c] = sqrtf(b / a);
        }
        d.snd = NULL; CHECK(fabsf(g[0] - 1.0f) < 0.01f && fabsf(g[1] - 2.0f) < 0.02f, "Send, MIX full: the cable over it (%.2f, %.2f)", g[0], g[1]); }
    /* VCA > EXT AUDIO (user 2026-12-19): the feedback heard, as much at any VOLUME; never past full scale; nothing at NOISE / EXT LEVEL 0 */
    {   float one, g[3], pk = 0, z = 0; const float vol[3] = { 0.2f, 0.5f, 1.0f };
        for (int v = 0; v < 3; v++) {
            float e[3] = { 0 };
            for (int c = 0; c < 3; c++) {                   /* no cable; the cable, level 0; level full */
                dfam_init(&d, SR, 1); d.p[DF_VOLUME] = vol[v]; d.p[DF_CUTOFF] = 0.7f; d.p[DF_RES] = 0.5f; d.p[DF_VCF_MOD] = 0.0f; d.p[DF_NOISE_LVL] = c == 2;
                if (c) dfam_patch(&d, DFO_VCA, DFI_EXT);
                for (int s = 0; s < 8; s++) dfam_set_step(&d, s, 0.5f, 1.0f);
                for (int i = 0; i < 88200; i++) { dfam_process(&d, 120.0f, i * 2.0 / SR, 1, &one, 1); e[c] += one * one; pk = fmaxf(pk, fabsf(one)); }
            }
            g[v] = 10.0f * log10f(e[2] / e[0]); z = fmaxf(z, fabsf(e[1] / e[0] - 1.0f));
        }
        CHECK(g[0] > 4.0f && g[1] > 4.0f && fabsf(g[0] - g[1]) < 1.0f && g[2] > 2.0f, "VCA > EXT AUDIO: heard at any VOLUME (%+.1f, %+.1f, %+.1f dB)", g[0], g[1], g[2]);
        CHECK(pk < 1.0f && z < 1e-3f, "the feedback: never past full scale (%.2f), none at level 0 (%.4f)", pk, z); }
    /* the kill: silent in 10 ms, a long decay ringing; a hit, or the song starting, and it plays */
    {   float one, after = 0, again = 0;
        dfam_init(&d, SR, 1); d.p[DF_VCA_DECAY] = 1.0f;
        for (int i = 0; i < 20000; i++) dfam_process(&d, 120.0f, i * 2.0 / SR, 1, &one, 1);
        dfam_kill(&d);
        for (int i = 20000; i < 60000; i++) { dfam_process(&d, 120.0f, i * 2.0 / SR, 1, &one, 1); if (i > 32000) after = fmaxf(after, fabsf(one)); }
        dfam_process(&d, 120.0f, 0, 0, &one, 1);
        for (int i = 0; i < 20000; i++) { dfam_process(&d, 120.0f, i * 2.0 / SR, 1, &one, 1); again = fmaxf(again, fabsf(one)); }
        CHECK(after < 1e-3f && again > 0.1f, "Shift + Play: silent (%.5f), the song starting plays again (%.2f)", after, again); }

    /* a patch that plays itself (VCO 2 > TRIGGER, VCO 1 > ADV: the manual's Insane Toms, Sequencer as an Oscillator): not
     * before the song, playing with it, stopped with it, silenced by the kill, again at a pad */
    for (int c = 0; c < 2; c++) {
        float one, lv[5] = { 0 };
        dfam_init(&d, SR, 1); d.p[DF_VCO1_FREQ] = d.p[DF_VCO2_FREQ] = 0.5f; d.p[DF_VCA_DECAY] = 0.3f;
        dfam_patch(&d, c ? DFO_VCO1 : DFO_VCO2, c ? DFI_ADV : DFI_TRIG);
        for (int ph = 0; ph < 5; ph++) {
            if (ph == 3) dfam_jump(&d, 0);
            if (ph == 4) dfam_kill(&d);
            for (int i = 0; i < 60000; i++) { dfam_process(&d, 120.0f, ph == 1 ? i * 2.0 / SR : 0, ph == 1, &one, 1); if (i > 50000) lv[ph] = fmaxf(lv[ph], fabsf(one)); }
        }
        CHECK(lv[0] < 1e-3f && lv[1] > 0.05f && lv[2] < 1e-3f && lv[3] > 0.05f && lv[4] < 1e-3f, "plays itself by %s: before %.4f, song %.2f, stopped %.4f, a pad %.2f, killed %.4f", c ? "ADV" : "TRIGGER", lv[0], lv[1], lv[2], lv[3], lv[4]); }

    /* a pad tapped sticks: the song stopped and started again begins on it, in every clock; ADVANCE doesn't stick */
    for (int c = 0; c < 3; c++) {
        float one; int first[3], n8 = -1;
        dfam_init(&d, SR, 1); d.p[DF_CLOCK] = c; d.p[DF_TEMPO] = 0.4f;
        for (int ph = 0; ph < 3; ph++) {
            if (ph == 2) dfam_tap(&d, 5);                          /* (stopped) */
            for (int i = 0; i < 30000; i++) {
                dfam_process(&d, 120.0f, i * 2.0 / SR, 1, &one, 1);
                if (i == 10) first[ph] = d.step;
                if (ph == 1 && i == 20000) dfam_tap(&d, 2);        /* (playing) */
                if (ph == 1 && i == 25000) dfam_advance(&d, 1);
            }
            for (int i = 0; i < 100; i++) dfam_process(&d, 120.0f, 0, 0, &one, 1);
            if (ph == 1) { dfam_process(&d, 120.0f, 0, 1, &one, 1); n8 = d.step; dfam_process(&d, 120.0f, 0, 0, &one, 1); }
        }
        CHECK(first[0] == 0 && first[1] == 0 && n8 == 2 && first[2] == 5, "clock %d: starts on the pad tapped last (%d %d %d %d)", c, first[0], first[1], n8, first[2]);
    }
    /* ... Locked, PITCH > TEMPO: each step keeps its own length in the rotated loop */
    {   float one; int len[2][8] = { { 0 } };
        for (int r = 0; r < 2; r++) {
            dfam_init(&d, SR, 1); d.p[DF_CLOCK] = 2; d.p[DF_RANGE] = 0.1f; d.pitch[5] = 1.0f; d.pitch[1] = 0.0f;
            dfam_patch(&d, DFO_PITCH, DFI_TEMPO);
            if (r) dfam_tap(&d, 5);
            for (int i = 0; i < 88200; i++) { dfam_process(&d, 120.0f, i * 2.0 / SR, 1, &one, 1); len[r][d.step]++; }
        }
        int worst = 0; for (int k = 0; k < 8; k++) { const int e = abs(len[0][k] - len[1][k]); if (e > worst) worst = e; }
        CHECK(worst < 50 && len[0][1] > 2 * len[0][5], "Locked, rotated: the steps' own lengths (off by %d samples; %d, %d)", worst, len[0][1], len[0][5]); }

    /* the track muted: silent at once, its steps going by; unmuted, it plays on where it would have been */
    {   float one, lv[3] = { 0 }; int st[2];
        for (int r = 0; r < 2; r++) {
            dfam_init(&d, SR, 1); d.p[DF_VCA_DECAY] = 1.0f;
            for (int i = 0; i < 90000; i++) {
                if (r && i == 30000) dfam_hush(&d, 1);
                if (r && i == 60000) dfam_hush(&d, 0);
                dfam_process(&d, 120.0f, i * 2.0 / SR, 1, &one, 1);
                if (r && i % 30000 > 12000) lv[i / 30000] = fmaxf(lv[i / 30000], fabsf(one));
            }
            st[r] = d.step;
        }
        CHECK(lv[0] > 0.1f && lv[1] < 1e-3f && lv[2] > 0.1f && st[0] == st[1], "muted: %.2f, %.5f, %.2f; step %d = %d", lv[0], lv[1], lv[2], st[0], st[1]); }

    /* the patch bay: one cable a jack */
    dfam_init(&d, SR, 1);
    dfam_patch(&d, DFO_VCO_EG, DFI_TEMPO);
    dfam_patch(&d, DFO_VCF_EG, DFI_TEMPO);
    CHECK(d.dest[DFO_VCO_EG] == -1 && d.src[DFI_TEMPO] == DFO_VCF_EG, "an input takes one cable: the new one");
    dfam_patch(&d, DFO_VCF_EG, DFI_FM);
    CHECK(d.src[DFI_TEMPO] == -1 && d.src[DFI_FM] == DFO_VCF_EG, "an output has one cable: it moves");
    dfam_patch(&d, DFO_VCF_EG, -1);
    CHECK(d.src[DFI_FM] == -1 && d.dest[DFO_VCF_EG] == -1, "pulled");

    /* velocity 0 is a rest: the hit before it rings on (it was cut in a sample: a click) */
    {   dfam_init(&d, SR, 1);
        d.p[DF_VCA_DECAY] = 0.7f;
        for (int k = 0; k < 8; k++) d.vel[k] = k == 0 ? 1.0f : 0.0f;
        static float out[8192]; double bb = 0.0;
        for (int i = 0; i < 8192; i += 256) { dfam_process(&d, 120.0f, bb, 1, out + i, 256); bb += 256 * 2.0 / SR; }
        float pre = 0, post = 0;
        for (int i = 5300; i < 5500; i++) pre = fmaxf(pre, fabsf(out[i]));
        for (int i = 5530; i < 5730; i++) post = fmaxf(post, fabsf(out[i]));
        CHECK(pre > 0.02f && post > 0.6f * pre, "a zero-velocity step after a hit: its tail rings on (%.3f -> %.3f)", pre, post);
    }

    /* the VCA's level never jumps in a sample (user: the clicks too bright): a soft hit after a loud ringing one */
    {   dfam_init(&d, SR, 1);
        d.p[DF_VCA_DECAY] = 0.8f;
        for (int k = 0; k < 8; k++) d.vel[k] = k == 0 ? 1.0f : 0.2f;
        float one, bb = 0.0, worst = 0.0f, prev = 0.0f;
        for (int i = 0; i < 7000; i++) {
            dfam_process(&d, 120.0f, bb, 1, &one, 1); bb += 2.0 / SR;
            if (i > 50) worst = fmaxf(worst, fabsf(d.amp_s - prev));
            prev = d.amp_s;
        }
        CHECK(worst < 0.06f, "the VCA level: no jump in a sample, a soft hit after a loud one (worst %.3f a sample)", worst);
    }

    /* a muted step is out of the sequence: the others, that much sooner, in every clock */
    {   static const int WANT[10] = { 0, 1, 3, 4, 6, 7, 0, 1, 3, 4 };
        dfam_init(&d, SR, 1); dfam_mute(&d, 2, 1); dfam_mute(&d, 5, 1);
        k = steps_at(&d, 120.0f, 55400, at, st, 64); ok = k >= 10;
        for (int i = 0; i < 10 && ok; i++) ok = st[i] == WANT[i] && abs(at[i] - (int)ceil(i * 5512.5)) <= 1;
        CHECK(ok, "Sync, 3 and 6 muted: six steps, on the grid (%d changes)", k);
        dfam_init(&d, SR, 1); dfam_mute(&d, 2, 1); dfam_mute(&d, 5, 1); d.p[DF_CLOCK] = 1; d.p[DF_TEMPO] = 0.4f;
        k = steps_at(&d, 120.0f, 88200, at, st, 64); ok = k >= 10;
        for (int i = 0; i < 10 && ok; i++) ok = st[i] == WANT[i] && (i < 2 || abs((at[i] - at[i - 1]) - (at[1] - at[0])) <= 2);
        CHECK(ok, "Free, 3 and 6 muted: six even steps (%d changes)", k);
        dfam_init(&d, SR, 1); dfam_mute(&d, 2, 1); dfam_mute(&d, 5, 1); d.p[DF_CLOCK] = 1; d.p[DF_TEMPO] = 0.4f; d.p[DF_SWING] = 1.0f;
        dfam_mute(&d, 7, 1);                                        /* (five: an odd loop still goes long, short, long, short) */
        k = steps_at(&d, 120.0f, 88200, at, st, 64); ok = k >= 10;
        for (int i = 1; i + 1 < 10 && ok; i++) ok = ((at[i] - at[i - 1]) > (at[i + 1] - at[i])) == (i & 1);
        CHECK(ok, "Free, swung, an odd loop: long and short by turns");
        dfam_init(&d, SR, 1); dfam_mute(&d, 2, 1); dfam_mute(&d, 5, 1); d.p[DF_CLOCK] = 2; d.p[DF_LOOP] = 1;
        k = steps_at(&d, 120.0f, 3 * 88200, at, st, 64); ok = k >= 10;
        const int one = ok ? at[6] : 0;
        for (int i = 0; i < 10 && ok; i++) ok = st[i] == WANT[i] && abs(at[i] - (int)(i * (double)one / 6)) <= 3;
        CHECK(ok && one % 11025 < 3, "Locked: the six share the loop (%d samples)", one);
        /* the first step muted: the song starts on the next; one left: over and over; none: silent, going by */
        dfam_init(&d, SR, 1); dfam_mute(&d, 0, 1); k = steps_at(&d, 120.0f, 44100, at, st, 64);
        CHECK(k >= 8 && st[0] == 1 && st[6] == 7 && st[7] == 1, "step 1 muted: from step 2, seven long");
        float x[256], pk = 0; int hits = 0; double bb = 0;
        dfam_init(&d, SR, 1); for (int i = 0; i < 8; i++) if (i != 4) dfam_mute(&d, i, 1);
        d.p[DF_VCA_DECAY] = 0.05f;
        for (int i = 0, up = 0; i < 44100; i++) { dfam_process(&d, 120.0f, bb, 1, x, 1); bb += 2.0 / SR; if (d.trig_n > 0 && !up) hits++; up = d.trig_n > 0; }
        CHECK(d.step == 4 && hits == 8, "one step left: every 16th (%d hits in a second)", hits);
        dfam_init(&d, SR, 1); for (int i = 0; i < 8; i++) dfam_mute(&d, i, 1);
        bb = 0; for (int i = 0; i < 170; i++) { dfam_process(&d, 120.0f, bb, 1, x, 256); bb += 512.0 / SR; for (int j = 0; j < 256; j++) pk = fmaxf(pk, fabsf(x[j])); }
        CHECK(pk < 1e-3f, "every step muted: silent (%.5f)", pk);
        /* while it plays, Sync: muted, the next one follows; unmuted, back where the song has it. Locked: from its next pass */
        for (int c = 0; c < 3; c += 2) {
            dfam_init(&d, SR, 1); d.p[DF_CLOCK] = c; d.p[DF_LOOP] = 1;
            static dfam_t e; e = d; double t = 0; int apart = 0, seen = 0;
            for (int i = 0; i < 44100 * 12; i++) {
                if (i == 30000) dfam_mute(&d, 3, 1);
                if (i == 44100 * 6 + 100) dfam_mute(&d, 3, 0);
                dfam_process(&d, 120.0f, t, 1, x, 1); dfam_process(&e, 120.0f, t, 1, x + 1, 1); t += 2.0 / SR;
                if (i > 44100 * 3 && i < 44100 * 6 && d.step == 3) seen++;
                if (i > 44100 * 9 && d.step != e.step) apart++;
            }
            CHECK(!seen && !apart, "clock %d: muted and unmuted as it plays: out (%d), then back in place (%d)", c, seen, apart);
        }
        /* a tap with steps out: from there on */
        for (int c = 0; c < 3; c++) {
            dfam_init(&d, SR, 1); d.p[DF_CLOCK] = c; d.p[DF_LOOP] = 1; dfam_mute(&d, 2, 1); bb = 0;
            for (int i = 0; i < 50000; i++) { dfam_process(&d, 120.0f, bb, 1, x, 1); bb += 2.0 / SR; }
            dfam_tap(&d, 1); int nx = -1;
            for (int i = 0; i < 60000 && nx < 0; i++) { dfam_process(&d, 120.0f, bb, 1, x, 1); bb += 2.0 / SR; if (d.step != 1) nx = d.step; }
            CHECK(nx == 3, "clock %d: tapped on 2 with 3 muted: 4 is next (%d)", c, nx + 1);
        }
        dfam_init(&d, SR, 1); dfam_mute(&d, 2, 1); d.step = 1; dfam_advance(&d, 1);
        ok = d.step == 3; dfam_advance(&d, -1); CHECK(ok && d.step == 1, "ADVANCE and back: past a muted step");
    }

    /* every step muted: no hit; ADVANCE: silent; RUN/STOP while playing: holds, then carries on */
    dfam_init(&d, SR, 1);
    for (int i = 0; i < 8; i++) dfam_mute(&d, i, 1);
    float buf[256]; dfam_process(&d, 120.0f, 0.0, 1, buf, 256);
    CHECK(d.step == 0 && d.e_vca < 0.01f, "a muted step doesn't sound (vca %.3f)", d.e_vca);
    dfam_advance(&d, 1);
    CHECK(d.step == 1 && d.e_vca < 0.01f, "ADVANCE moves silently");
    dfam_runstop(&d, 1);
    double b = 256 * 2.0 / SR;
    for (int i = 0; i < 40; i++) { dfam_process(&d, 120.0f, b, 1, buf, 256); b += 256 * 2.0 / SR; }
    CHECK(d.step == 1, "stopped: it stays (%d)", d.step);
    dfam_runstop(&d, 1);
    int moved = -1;
    for (int i = 0; i < 40 && moved < 0; i++) { dfam_process(&d, 120.0f, b, 1, buf, 256); b += 256 * 2.0 / SR; if (d.step != 1) moved = d.step; }
    CHECK(moved == 2, "running again: on to the next step (%d)", moved);

    /* any patch stays finite and bounded (audio into TEMPO, the VCA back in, a self-clocking loop) */
    static const int P[][2] = { { DFO_VCO1, DFI_TEMPO }, { DFO_VCA, DFI_EXT }, { DFO_VCO2, DFI_FM }, { DFO_TRIG, DFI_ADV },
                                { DFO_VCA_EG, DFI_VCF_MOD }, { DFO_PITCH, DFI_VCO2_CV }, { DFO_VEL, DFI_VCA_DECAY }, { DFO_VCO_EG, DFI_RUN } };
    dfam_init(&d, SR, 3);
    d.p[DF_RES] = 1.0f; d.p[DF_FM] = 1.0f; d.p[DF_NOISE_LVL] = 1.0f; d.p[DF_VCO2_LVL] = 1.0f; d.p[DF_VCF_MOD] = 1.0f;
    for (int s = 0; s < 8; s++) dfam_set_step(&d, s, s / 7.0f, 1.0f);
    for (int c = 0; c < 8; c++) dfam_patch(&d, P[c][0], P[c][1]);
    int bad = 0; float pk = 0; b = 0;
    for (int i = 0; i < 44100 * 3 / 256; i++) {
        dfam_process(&d, 120.0f, b, 1, buf, 256); b += 256 * 2.0 / SR;
        for (int j = 0; j < 256; j++) { if (!isfinite(buf[j])) bad++; else if (fabsf(buf[j]) > pk) pk = fabsf(buf[j]); }
    }
    CHECK(!bad && pk < 4.0f, "every jack patched at once: finite (%d bad), bounded (peak %.2f)", bad, pk);

    /* DRIVE (user: 'D is awesome'): after the filter, into a ceiling: turned up, louder and denser, the peaks
     * held; a resonant zap keeps its ring (the ladder runs clean: driving its input choked it) */
    {   float crest[2], rms[2], pk[2], ring[2];
        for (int k2 = 0; k2 < 2; k2++) {
            dfam_init(&d, SR, 1);
            d.p[DF_DRIVE] = k2 ? 1.0f : 0.0f; d.p[DF_VCO1_FREQ] = 0.17f; d.p[DF_VCO1_EG] = 0.8f; d.p[DF_VCO_DECAY] = 0.27f;
            d.p[DF_CUTOFF] = 0.5f; d.p[DF_VCA_DECAY] = 0.47f;
            double e = 0, bb = 0; float p2 = 0; int n2 = 0;
            for (int i = 0; i < 44100 * 2 / 256; i++) {
                dfam_process(&d, 120.0f, bb, 1, buf, 256); bb += 256 * 2.0 / SR;
                for (int j = 0; j < 256; j++) { e += buf[j] * buf[j]; n2++; if (fabsf(buf[j]) > p2) p2 = fabsf(buf[j]); }
            }
            rms[k2] = sqrtf((float)(e / n2)); pk[k2] = p2; crest[k2] = 20.0f * log10f(p2 / rms[k2]);
            /* a zap: resonance high, the filter swept; its ring as the energy over 2 kHz (a first difference) */
            dfam_init(&d, SR, 1);
            d.p[DF_DRIVE] = k2 ? 1.0f : 0.0f; d.p[DF_RES] = 0.9f; d.p[DF_VCF_EG] = 0.95f; d.p[DF_CUTOFF] = 0.35f; d.p[DF_VCF_DECAY] = 0.35f;
            e = 0; bb = 0; float prev = 0;
            for (int i = 0; i < 44100 * 2 / 256; i++) {
                dfam_process(&d, 120.0f, bb, 1, buf, 256); bb += 256 * 2.0 / SR;
                for (int j = 0; j < 256; j++) { const float df = buf[j] - prev; prev = buf[j]; e += df * df; }
            }
            ring[k2] = (float)e;
        }
        const float lv = 20.0f * log10f(rms[1] / rms[0]), rg = 10.0f * log10f(ring[1] / ring[0]);
        CHECK(lv > 3.0f && crest[1] < crest[0] - 2.0f && pk[1] < 0.99f,
              "DRIVE 0 -> 1: louder (%+.1f dB), denser (peak/rms %.1f -> %.1f), the peaks held (%.2f)", lv, crest[0], crest[1], pk[1]);
        CHECK(rg > 0.0f, "DRIVE 0 -> 1: a zap's ring kept (%+.1f dB over the top)", rg); }

    /* VELOCITY -> VCF MOD (user: "doesn't do a lot"): the knob its depth, even: at 30 % a loud step's filter
     * well over a quiet one's (brightness: the first difference's energy against the whole) */
    {   float bright[2];
        for (int k2 = 0; k2 < 2; k2++) {
            dfam_init(&d, SR, 1);
            d.p[DF_VCF_MOD] = 0.3f; d.p[DF_CUTOFF] = 0.35f; d.p[DF_VCF_EG] = 0.5f; d.p[DF_VCO1_WAVE] = 1.0f; d.p[DF_VCO1_EG] = 0.5f;
            d.p[DF_DRIVE] = 0.0f; d.p[DF_VCA_DECAY] = 0.6f;
            for (int st2 = 0; st2 < 8; st2++) dfam_set_step(&d, st2, 0.0f, k2 ? 1.0f : 0.4f);
            dfam_patch(&d, DFO_VEL, DFI_VCF_MOD);
            double e = 0, ed = 0, bb = 0; float prev = 0;
            for (int i = 0; i < 44100 / 256; i++) {
                dfam_process(&d, 120.0f, bb, 1, buf, 256); bb += 256 * 2.0 / SR;
                for (int j = 0; j < 256; j++) { const float df = buf[j] - prev; prev = buf[j]; e += buf[j] * buf[j]; ed += df * df; }
            }
            bright[k2] = (float)(ed / (e + 1e-12));
        }
        const float db = 10.0f * log10f(bright[1] / bright[0]);
        CHECK(db > 1.5f, "VELOCITY -> VCF MOD at 30 %% (an octave apart; was +0.4): a loud step brighter than a quiet one (%+.1f dB)", db); }

    if (fails) { printf("%d FAILED\n", fails); return 1; }
    /* the filter ring (user 2026-12-16): no oscillators, full RES: it rings by itself, and after a couple of
     * seconds each hit is a kick, loud, low (the cutoff's pitch, ~60 Hz) */
    {
        static float rb[22050];
        dfam_init(&d, SR, 1);
        d.p[DF_VCO1_LVL] = 0; d.p[DF_VCO2_LVL] = 0; d.p[DF_NOISE_LVL] = 0; d.p[DF_CUTOFF] = 0.1f; d.p[DF_RES] = 1.0f;
        d.p[DF_VCF_EG] = 0.65f; d.p[DF_VCF_DECAY] = 0.25f; d.p[DF_VCA_DECAY] = 0.35f; d.p[DF_CLOCK] = 1.0f;
        float pk = 0; int zc = 0;
        for (int h = 0; h < 6; h++) {
            dfam_jump(&d, h % 8); dfam_process(&d, 120.0f, 0, 0, rb, 22050);
            if (h == 5) { for (int i = 0; i < 22050; i++) pk = fmaxf(pk, fabsf(rb[i])); for (int i = 1; i < 4410; i++) zc += (rb[i - 1] < 0) != (rb[i] < 0); }
        }
        const float db = 20.0f * log10f(pk + 1e-9f), hz = zc * 5.0f;
        CHECK(db > -9.0f && db < -0.05f && hz > 30.0f && hz < 150.0f, "the filter ring: a kick (%.1f dBFS, ~%.0f Hz)", db, hz);
        printf("filter ring kick: %.1f dBFS, ~%.0f Hz\n", db, hz);
    }
    printf("dfam tests: all passed\n");
    return 0;
}
