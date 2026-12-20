/* Listening renders for Moono's delay: a few short phrases through the engine and its delay, as
 * stereo WAVs (32-bit float).
 *
 *   delay_render <scenario> [key=value ...] -o out.wav
 *
 * Scenarios: pluck (an 1/8 dotted echo on a plucky line), lead (a held melody, free time, wide),
 * dub (stabs, ping pong, long feedback), bend (a held note while Time moves: the pitch bends),
 * sing (high feedback: blooms, then self-oscillates, bounded), dry (the same as pluck, Mix 0),
 * longpluck (longer notes, ringing ~1 s, the same echo as pluck).
 * key=value: any parameter of dsp/params.h (engine units or option labels), after the scenario's. */
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "../dsp/moono_dsp.h"
#include "../dsp/moono_delay.h"

#define SR 44100.0f
#define BLOCK 128

typedef struct { float at, len; int note, vel; } ev_t;   /* beats */

static void wav_write(const char *path, const float *lr, int frames) {
    FILE *f = fopen(path, "wb");
    if (!f) { perror(path); exit(1); }
    uint32_t data = (uint32_t)frames * 2 * 4, sz = 36 + data, sr = (uint32_t)SR, br = sr * 8;
    uint16_t fmt = 3, ch = 2, ba = 8, bits = 32;
    uint32_t sixteen = 16;
    fwrite("RIFF", 1, 4, f); fwrite(&sz, 4, 1, f); fwrite("WAVEfmt ", 1, 8, f); fwrite(&sixteen, 4, 1, f);
    fwrite(&fmt, 2, 1, f); fwrite(&ch, 2, 1, f); fwrite(&sr, 4, 1, f); fwrite(&br, 4, 1, f);
    fwrite(&ba, 2, 1, f); fwrite(&bits, 2, 1, f); fwrite("data", 1, 4, f); fwrite(&data, 4, 1, f);
    fwrite(lr, 4, (size_t)frames * 2, f);
    fclose(f);
}

static moono_t m;
static moono_delay_t dl;

static void set(const char *k, const char *v) {
    if (!moono_set_by_key(&m, k, v)) { fprintf(stderr, "unknown %s\n", k); exit(2); }
    int id = moono_param_index(k); if (id >= 0) moono_snap(&m, id, m.p[id]);   /* (set before playing: no glide from the defaults) */
}

int main(int argc, char **argv) {
    if (argc < 2) { fprintf(stderr, "usage: delay_render <pluck|longpluck|lead|dub|bend|sing|dry> [key=value ...] -o out.wav\n"); return 2; }
    const char *sc = argv[1], *outp = "delay.wav";
    moono_init(&m, SR, 11);
    moono_delay_init(&dl, SR, 11);
    float bpm = 110.0f, secs = 9.0f;
    static ev_t evs[64];
    int ne = 0;
    /* a Moog-ish sound to start from: the scenario sets the rest */
    set("cutoff", "0.42"); set("emphasis", "0.35"); set("contour", "0.55"); set("f_decay", "0.35");
    set("a_decay", "0.45"); set("a_sustain", "0.6"); set("a_release", "0.25"); set("sub_lvl", "0.3");
    if (!strcmp(sc, "pluck") || !strcmp(sc, "dry")) {
        set("a_sustain", "0"); set("a_decay", "0.3"); set("f_decay", "0.25"); set("f_sustain", "0");
        set("dly_sync", "Tempo"); set("dly_time", "0.5"); set("dly_fdbk", "0.42"); set("dly_mix", "0.38");
        set("dly_space", "0.62");
        const int line[] = { 48, 55, 60, 63, 60, 55, 51, 53 };
        for (int b = 0; b < 2; b++) for (int i = 0; i < 8; i++) if (!(b == 1 && i > 4)) evs[ne++] = (ev_t){ b * 4.0f + i * 0.5f, 0.25f, line[i], i % 2 ? 90 : 120 };
        if (!strcmp(sc, "dry")) set("dly_mix", "0");
    } else if (!strcmp(sc, "longpluck")) {                      /* a longer pluck: notes ring ~1 s */
        set("a_sustain", "0"); set("a_decay", "0.55"); set("a_release", "0.45");
        set("f_decay", "0.5"); set("f_sustain", "0.1"); set("contour", "0.55");
        set("dly_sync", "Tempo"); set("dly_time", "0.5"); set("dly_fdbk", "0.42"); set("dly_mix", "0.38");
        set("dly_space", "0.62");
        const int line[] = { 48, 55, 63, 60, 58, 55 };
        for (int i = 0; i < 6; i++) evs[ne++] = (ev_t){ i * 1.0f + (i > 2 ? 1.0f : 0.0f), 0.5f, line[i], i % 2 ? 95 : 120 };
    } else if (!strcmp(sc, "lead")) {
        set("cutoff", "0.5"); set("glide", "0.25"); set("a_sustain", "0.8"); set("contour", "0.4");
        set("dly_time", "0.62"); set("dly_fdbk", "0.5"); set("dly_tone", "0.35"); set("dly_space", "0.7"); set("dly_mix", "0.35");
        const int mel[] = { 67, 70, 72, 70, 67, 65, 67 };
        const float len[] = { 1.5f, 0.5f, 2.0f, 0.5f, 0.5f, 0.5f, 3.0f };
        float t = 0; for (int i = 0; i < 7; i++) { evs[ne++] = (ev_t){ t, len[i] * 0.95f, mel[i], 100 }; t += len[i]; }
        secs = 11.0f;
    } else if (!strcmp(sc, "dub")) {
        bpm = 80.0f; secs = 12.0f;
        set("a_sustain", "0"); set("a_decay", "0.35"); set("f_decay", "0.3"); set("f_sustain", "0"); set("emphasis", "0.55");
        set("dly_sync", "Tempo"); set("dly_time", "0.72"); set("dly_fdbk", "0.72"); set("dly_tone", "0.3"); set("dly_ping", "On"); set("dly_mix", "0.45");
        evs[ne++] = (ev_t){ 0.5f, 0.3f, 51, 120 }; evs[ne++] = (ev_t){ 4.5f, 0.3f, 58, 110 }; evs[ne++] = (ev_t){ 7.0f, 0.3f, 55, 120 };
    } else if (!strcmp(sc, "bend")) {
        secs = 10.0f;
        set("a_sustain", "0"); set("a_decay", "0.25"); set("f_sustain", "0");
        set("dly_time", "0.55"); set("dly_fdbk", "0.6"); set("dly_mix", "0.45");
        for (int i = 0; i < 8; i++) evs[ne++] = (ev_t){ i * 0.5f, 0.2f, i % 2 ? 60 : 48, 110 };
    } else if (!strcmp(sc, "sing")) {
        secs = 12.0f;
        set("a_sustain", "0"); set("a_decay", "0.3"); set("f_sustain", "0");
        set("dly_time", "0.45"); set("dly_fdbk", "0.9"); set("dly_tone", "0.45"); set("dly_mix", "0.45");
        evs[ne++] = (ev_t){ 0.0f, 0.25f, 55, 120 }; evs[ne++] = (ev_t){ 1.0f, 0.25f, 62, 110 };
    } else { fprintf(stderr, "unknown scenario %s\n", sc); return 2; }
    for (int i = 2; i < argc; i++) {
        if (!strcmp(argv[i], "-o") && i + 1 < argc) { outp = argv[++i]; continue; }
        char k[64]; const char *eq = strchr(argv[i], '=');
        if (!eq || eq - argv[i] >= 63) { fprintf(stderr, "bad %s\n", argv[i]); return 2; }
        memcpy(k, argv[i], (size_t)(eq - argv[i])); k[eq - argv[i]] = 0;
        set(k, eq + 1);
    }
    int frames = (int)(secs * SR);
    float *lr = calloc((size_t)frames * 2, sizeof(float));
    float mono[BLOCK], l[BLOCK], r[BLOCK];
    const float spb = 60.0f / bpm * SR;
    int on[64] = { 0 };
    for (int f0 = 0; f0 < frames; f0 += BLOCK) {
        int n = frames - f0 < BLOCK ? frames - f0 : BLOCK;
        for (int e = 0; e < ne; e++) {
            int a = (int)(evs[e].at * spb), b = (int)((evs[e].at + evs[e].len) * spb);
            if (!on[e] && a < f0 + n && a >= f0) { moono_note_on(&m, evs[e].note, evs[e].vel); on[e] = 1; }
            if (on[e] == 1 && b < f0 + n && b >= f0) { moono_note_off(&m, evs[e].note); on[e] = 2; }
        }
        if (!strcmp(sc, "bend")) {                     /* Time: 0.55 -> 0.35 at 3 s, back up at 6 s */
            float t = f0 / SR;
            if (t > 3.0f && t < 3.05f) moono_set(&m, MP_DLY_TIME, 0.35f);
            if (t > 6.0f && t < 6.05f) moono_set(&m, MP_DLY_TIME, 0.6f);
        }
        moono_tempo(&m, bpm, -1.0);
        moono_render(&m, mono, n);
        float q[MP_COUNT];
        moono_delay_process(&dl, moono_fx_params(&m, q), bpm, mono, NULL, l, r, n);
        for (int i = 0; i < n; i++) { lr[2 * (f0 + i)] = l[i]; lr[2 * (f0 + i) + 1] = r[i]; }
    }
    float peak = 0;
    for (int i = 0; i < frames * 2; i++) if (fabsf(lr[i]) > peak) peak = fabsf(lr[i]);
    wav_write(outp, lr, frames);
    printf("%s: %.1f s, peak %.2f (%.1f dBFS)\n", outp, secs, peak, 20 * log10f(peak + 1e-9f));
    free(lr);
    return 0;
}
