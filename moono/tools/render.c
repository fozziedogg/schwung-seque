/* moono desktop harness.
 *
 *   render <scenario> [key=value ...] [-o out.wav]   render a scenario to a 32-bit float WAV
 *   render analyze <file.wav> [f0] [start_s] [len_s] spectrum: harmonics, inharmonic floor, pitch
 *   render check                                     aliasing, self-oscillation tracking, CPU
 *   render bench [key=value ...]                     microseconds per 128-frame block
 *
 * Scenarios: sweep reso selfosc drive bass lead alias. key=value sets any parameter in
 * dsp/params.h, by number (0..1, or an option index) or by option label (filter=Pair). */

#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#include "../dsp/moono_dsp.h"

#define SR 44100.0f
#define BLOCK 128
#define BLOCK_US (1e6 * BLOCK / SR)

/* ---- WAV ------------------------------------------------------------------------------------ */

static void put32(FILE *f, uint32_t v) { fwrite(&v, 4, 1, f); }
static void put16(FILE *f, uint16_t v) { fwrite(&v, 2, 1, f); }

static int wav_write(const char *path, const float *x, int n, int sr) {
    FILE *f = fopen(path, "wb");
    if (!f) { perror(path); return 0; }
    fwrite("RIFF", 1, 4, f); put32(f, 36 + n * 4); fwrite("WAVEfmt ", 1, 8, f);
    put32(f, 16); put16(f, 3); put16(f, 1); put32(f, sr); put32(f, sr * 4); put16(f, 4); put16(f, 32);
    fwrite("data", 1, 4, f); put32(f, n * 4);
    fwrite(x, 4, (size_t)n, f);
    fclose(f);
    return 1;
}

/* reads 16-bit PCM or 32-bit float, any channel count (keeps the first) */
static float *wav_read(const char *path, int *n_out, int *sr_out) {
    FILE *f = fopen(path, "rb");
    if (!f) { perror(path); return NULL; }
    char id[4]; uint32_t sz; int fmt = 0, ch = 0, bits = 0, sr = 0;
    float *x = NULL;
    fseek(f, 12, SEEK_SET);
    while (fread(id, 1, 4, f) == 4 && fread(&sz, 4, 1, f) == 1) {
        if (!memcmp(id, "fmt ", 4)) {
            uint16_t a, c, b; uint32_t r, br; uint16_t ba;
            fread(&a, 2, 1, f); fread(&c, 2, 1, f); fread(&r, 4, 1, f); fread(&br, 4, 1, f);
            fread(&ba, 2, 1, f); fread(&b, 2, 1, f);
            fmt = a; ch = c; sr = (int)r; bits = b;
            fseek(f, (long)sz - 16, SEEK_CUR);
        } else if (!memcmp(id, "data", 4)) {
            int bps = bits / 8, n = (int)(sz / (uint32_t)(bps * ch));
            x = malloc(sizeof(float) * (size_t)n);
            unsigned char *raw = malloc(sz);
            fread(raw, 1, sz, f);
            for (int i = 0; i < n; i++) {
                unsigned char *p = raw + (size_t)i * bps * ch;
                if (fmt == 3 && bits == 32) { float v; memcpy(&v, p, 4); x[i] = v; }
                else if (bits == 16) { int16_t v; memcpy(&v, p, 2); x[i] = v / 32768.0f; }
                else if (bits == 24) { int32_t v = (p[0] << 8) | (p[1] << 16) | (p[2] << 24); x[i] = v / 2147483648.0f; }
                else x[i] = 0;
            }
            free(raw);
            *n_out = n;
            break;
        } else fseek(f, (long)sz, SEEK_CUR);
    }
    fclose(f);
    *sr_out = sr;
    return x;
}

/* ---- FFT analysis --------------------------------------------------------------------------- */

static void fft(double *re, double *im, int n) {
    for (int i = 1, j = 0; i < n; i++) {
        int bit = n >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) { double t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (int len = 2; len <= n; len <<= 1) {
        double ang = -2.0 * M_PI / len;
        double wr = cos(ang), wi = sin(ang);
        for (int i = 0; i < n; i += len) {
            double cr = 1.0, ci = 0.0;
            for (int k = 0; k < len / 2; k++) {
                int a = i + k, b = a + len / 2;
                double tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
                re[b] = re[a] - tr; im[b] = im[a] - ti;
                re[a] += tr; im[a] += ti;
                double nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
            }
        }
    }
}

typedef struct {
    double f0;            /* measured fundamental, Hz */
    double harm_db[10];   /* harmonics 1..10 re the fundamental */
    double inharm_db;     /* everything off the harmonic series (aliasing + noise) re the fundamental */
    double inharm15_db;   /* the same, below 15 kHz only */
    double level_db;      /* fundamental re full scale */
} analysis_t;

static int analyze(const float *x, int n, double sr, double f0_hint, analysis_t *r) {
    int N = 1;
    while (N * 2 <= n && N < 65536) N *= 2;
    if (N < 4096) return 0;
    double *re = calloc((size_t)N, sizeof(double)), *im = calloc((size_t)N, sizeof(double));
    double wsum = 0;
    for (int i = 0; i < N; i++) {
        double t = 2.0 * M_PI * i / N;   /* 4-term Blackman-Harris: sidelobes -92 dB */
        double w = 0.35875 - 0.48829 * cos(t) + 0.14128 * cos(2 * t) - 0.01168 * cos(3 * t);
        re[i] = x[i] * w;
        wsum += w;
    }
    fft(re, im, N);
    int nb = N / 2;
    double *p = malloc(sizeof(double) * (size_t)nb);
    for (int i = 0; i < nb; i++) p[i] = re[i] * re[i] + im[i] * im[i];
    double hz = sr / N;

    int lo = (int)(20.0 / hz), hi = nb - 1, pk = lo;
    if (f0_hint > 0) { lo = (int)(f0_hint * 0.94 / hz); hi = (int)(f0_hint * 1.06 / hz) + 1; }
    for (int i = lo; i <= hi && i < nb; i++) if (p[i] > p[pk]) pk = i;
    double a = log(p[pk - 1] + 1e-300), b = log(p[pk] + 1e-300), c = log(p[pk + 1] + 1e-300);
    double off = 0.5 * (a - c) / (a - 2 * b + c);
    r->f0 = (pk + off) * hz;

    const int W = 5;   /* Blackman-Harris main lobe: +-4 bins */
    char *used = calloc((size_t)nb, 1);
    for (int i = 0; i < (int)(25.0 / hz) && i < nb; i++) used[i] = 1;   /* DC and sub-audio */
    double fund = 0;
    for (int h = 1; h * r->f0 < sr / 2 - W * hz; h++) {
        int c0 = (int)lround(h * r->f0 / hz);
        double e = 0;
        for (int i = c0 - W; i <= c0 + W; i++) if (i >= 0 && i < nb && !used[i]) { e += p[i]; used[i] = 1; }
        if (h == 1) fund = e;
        if (h <= 10) r->harm_db[h - 1] = 10 * log10((e + 1e-300) / (fund + 1e-300));
    }
    double rest = 0, rest15 = 0;
    for (int i = 0; i < nb; i++) if (!used[i]) { rest += p[i]; if (i * hz < 15000) rest15 += p[i]; }
    r->inharm_db = 10 * log10((rest + 1e-300) / (fund + 1e-300));
    r->inharm15_db = 10 * log10((rest15 + 1e-300) / (fund + 1e-300));
    /* a full-scale sine's power through this window: (wsum/2)^2 * main-lobe sum ~ calibrate */
    r->level_db = 10 * log10(fund / ((wsum / 2) * (wsum / 2) * 1.0 + 1e-300)) ;
    free(re); free(im); free(p); free(used);
    return 1;
}

static void print_analysis(const analysis_t *r) {
    printf("f0 %.3f Hz   level %.1f dBFS   off-harmonic %.1f dB (below 15 kHz %.1f dB)\n  harmonics:",
           r->f0, r->level_db, r->inharm_db, r->inharm15_db);
    for (int h = 1; h < 10; h++) printf(" %d:%.1f", h + 1, r->harm_db[h]);
    printf("\n");
}

/* ---- scenarios ------------------------------------------------------------------------------ */

typedef struct {
    moono_t m;
    float *buf;
    int n, cap;
} ctx_t;

static void run(ctx_t *c, float seconds) {
    int frames = (int)(seconds * SR);
    if (c->n + frames > c->cap) {
        c->cap = (c->n + frames) * 2;
        c->buf = realloc(c->buf, sizeof(float) * (size_t)c->cap);
    }
    for (int done = 0; done < frames; done += BLOCK) {
        int k = frames - done < BLOCK ? frames - done : BLOCK;
        moono_render(&c->m, c->buf + c->n + done, k);
    }
    c->n += frames;
}

/* render while moving a parameter linearly from a to b */
static void ramp(ctx_t *c, int id, float a, float b, float seconds) {
    int blocks = (int)(seconds * SR / BLOCK);
    for (int i = 0; i < blocks; i++) {
        moono_set(&c->m, id, a + (b - a) * i / (float)(blocks - 1));
        run(c, BLOCK / SR);
    }
}

static void note(ctx_t *c, int n, int vel, float on_s, float off_s) {
    moono_note_on(&c->m, n, vel);
    run(c, on_s);
    moono_note_off(&c->m, n);
    if (off_s > 0) run(c, off_s);
}

static void apply_args(moono_t *m, int argc, char **argv) {
    for (int i = 0; i < argc; i++) {
        char kv[128];
        snprintf(kv, sizeof kv, "%s", argv[i]);
        char *eq = strchr(kv, '=');
        if (!eq) continue;
        *eq = 0;
        if (!moono_set_by_key(m, kv, eq + 1)) fprintf(stderr, "unknown parameter or value: %s\n", argv[i]);
    }
}

/* scenario defaults are set first, then the command line overrides them */
static int scenario(ctx_t *c, const char *name, int argc, char **argv) {
    moono_t *m = &c->m;
    if (!strcmp(name, "sweep")) {
        moono_set(m, MP_EMPHASIS, 0.6f); moono_set(m, MP_CONTOUR, 0); moono_set(m, MP_A_SUSTAIN, 1);
        apply_args(m, argc, argv);
        moono_note_on(m, 36, 100);
        ramp(c, MP_CUTOFF, 0.0f, 1.0f, 8.0f);
        moono_note_off(m, 36); run(c, 1.0f);
    } else if (!strcmp(name, "reso")) {
        moono_set(m, MP_CUTOFF, 0.45f); moono_set(m, MP_CONTOUR, 0); moono_set(m, MP_A_SUSTAIN, 1);
        apply_args(m, argc, argv);
        moono_note_on(m, 36, 100);
        ramp(c, MP_EMPHASIS, 0.0f, 1.0f, 8.0f);
        moono_note_off(m, 36); run(c, 1.0f);
    } else if (!strcmp(name, "selfosc")) {
        moono_set(m, MP_OSC1_LVL, 0); moono_set(m, MP_OSC2_LVL, 0); moono_set(m, MP_EMPHASIS, 1.0f);
        moono_set(m, MP_CONTOUR, 0); moono_set(m, MP_KEYTRACK, 0.6823278f); moono_set(m, MP_CUTOFF, 0.371f);   /* x + x^3 = 1: 100% tracking */
        moono_set(m, MP_A_SUSTAIN, 1); moono_set(m, MP_AGE, 0);
        apply_args(m, argc, argv);
        for (int n = 36; n <= 84; n += 12) note(c, n, 100, 1.5f, 0.0f);
        run(c, 0.5f);
    } else if (!strcmp(name, "drive")) {
        moono_set(m, MP_CUTOFF, 0.7f); moono_set(m, MP_EMPHASIS, 0.3f); moono_set(m, MP_CONTOUR, 0);
        moono_set(m, MP_A_SUSTAIN, 1); moono_set(m, MP_OSC2_LVL, 0.8f);
        apply_args(m, argc, argv);
        moono_note_on(m, 36, 100);
        ramp(c, MP_DRIVE, 0.0f, 1.0f, 8.0f);
        moono_note_off(m, 36); run(c, 1.0f);
    } else if (!strcmp(name, "bass")) {
        moono_set(m, MP_CUTOFF, 0.22f); moono_set(m, MP_EMPHASIS, 0.45f); moono_set(m, MP_CONTOUR, 0.62f);
        moono_set(m, MP_F_DECAY, 0.32f); moono_set(m, MP_F_SUSTAIN, 0.0f); moono_set(m, MP_A_DECAY, 0.45f);
        moono_set(m, MP_A_SUSTAIN, 0.6f); moono_set(m, MP_A_RELEASE, 0.15f); moono_set(m, MP_OSC2_TUNE, 0.25f);
        moono_set(m, MP_DRIVE, 0.35f);
        apply_args(m, argc, argv);
        static const int riff[16] = { 36, 36, 48, 36, 39, 36, 46, 36, 36, 43, 36, 48, 41, 36, 39, 34 };
        static const int vel[16] = { 120, 70, 100, 70, 110, 70, 95, 70, 120, 80, 70, 105, 90, 70, 100, 85 };
        float step = 60.0f / 120.0f / 4.0f;
        for (int bar = 0; bar < 2; bar++)
            for (int i = 0; i < 16; i++) note(c, riff[i], vel[i], step * 0.6f, step * 0.4f);
        run(c, 1.0f);
    } else if (!strcmp(name, "lead")) {
        moono_set(m, MP_CUTOFF, 0.45f); moono_set(m, MP_EMPHASIS, 0.35f); moono_set(m, MP_CONTOUR, 0.4f);
        moono_set(m, MP_F_ATTACK, 0.25f); moono_set(m, MP_F_DECAY, 0.6f); moono_set(m, MP_F_SUSTAIN, 0.5f);
        moono_set(m, MP_GLIDE, 0.45f); moono_set(m, MP_LEGATO, 1); moono_set(m, MP_A_RELEASE, 0.45f);
        apply_args(m, argc, argv);
        static const int line[8] = { 60, 63, 67, 70, 72, 70, 67, 74 };
        moono_note_on(m, line[0], 100); run(c, 0.5f);
        for (int i = 1; i < 8; i++) { moono_note_on(m, line[i], 100); moono_note_off(m, line[i - 1]); run(c, 0.5f); }
        moono_note_off(m, line[7]); run(c, 1.5f);
    } else if (!strcmp(name, "alias")) {
        moono_set(m, MP_OSC2_LVL, 0); moono_set(m, MP_CUTOFF, 1); moono_set(m, MP_EMPHASIS, 0);
        moono_set(m, MP_CONTOUR, 0); moono_set(m, MP_KEYTRACK, 0); moono_set(m, MP_AGE, 0);
        moono_set(m, MP_A_SUSTAIN, 1); moono_set(m, MP_DRIVE, 0); moono_set(m, MP_OSC2_TUNE, 0.5f);
        apply_args(m, argc, argv);
        moono_note_on(m, 96, 127); run(c, 3.0f);
        moono_note_off(m, 96);
    } else return 0;
    return 1;
}

/* ---- check ---------------------------------------------------------------------------------- */

static double alias_db(const char *wave, const char *os, const char *filter, double *below15) {
    ctx_t c = {0};
    moono_init(&c.m, SR, 1);
    char a[32], b[32], f[32];
    snprintf(a, sizeof a, "osc1_wave=%s", wave); snprintf(b, sizeof b, "oversample=%s", os);
    snprintf(f, sizeof f, "filter=%s", filter);
    char *args[] = { a, b, f };
    scenario(&c, "alias", 3, args);
    analysis_t r;
    analyze(c.buf + (int)SR, c.n - (int)SR, SR, 440.0 * pow(2, (96 - 69) / 12.0), &r);
    free(c.buf);
    *below15 = r.inharm15_db;
    return r.inharm_db;
}

static void selfosc_track(const char *filter, const char *os) {
    ctx_t c = {0};
    moono_init(&c.m, SR, 1);
    char f[32], o[32];
    snprintf(f, sizeof f, "filter=%s", filter); snprintf(o, sizeof o, "oversample=%s", os);
    char *args[] = { f, o };
    scenario(&c, "selfosc", 2, args);
    printf("  %-7s %-3s", filter, os);
    double ref = 0;
    for (int i = 0; i < 5; i++) {
        int start = (int)((i * 1.5 + 0.5) * SR), len = (int)(1.0 * SR);
        analysis_t r;
        double expect = 440.0 * pow(2, (36 + 12 * i - 69) / 12.0);
        analyze(c.buf + start, len, SR, 0, &r);
        if (i == 0) ref = r.f0 / expect;
        double cents = 1200 * log2(r.f0 / expect / ref);
        printf("  %4.0fHz %+5.1fc %5.1fdB", r.f0, cents, r.level_db);
    }
    printf("\n");
    free(c.buf);
}

static double bench_us(int argc, char **argv, float seconds) {
    static moono_t m;
    moono_init(&m, SR, 7);
    moono_set(&m, MP_CUTOFF, 0.3f); moono_set(&m, MP_EMPHASIS, 0.6f); moono_set(&m, MP_CONTOUR, 0.6f);
    moono_set(&m, MP_SUB_LVL, 0.5f); moono_set(&m, MP_NOISE_LVL, 0.2f);
    apply_args(&m, argc, argv);
    float out[BLOCK];
    int blocks = (int)(seconds * SR / BLOCK);
    struct timespec t0, t1;
    clock_gettime(CLOCK_MONOTONIC, &t0);
    for (int b = 0; b < blocks; b++) {
        if (b % 40 == 0) moono_note_on(&m, 36 + (b / 40) % 24, 100);
        if (b % 40 == 30) moono_note_off(&m, 36 + (b / 40) % 24);
        moono_render(&m, out, BLOCK);
    }
    clock_gettime(CLOCK_MONOTONIC, &t1);
    volatile float sink = out[0]; (void)sink;
    double us = ((t1.tv_sec - t0.tv_sec) * 1e9 + (t1.tv_nsec - t0.tv_nsec)) / 1e3;
    return us / blocks;
}

/* the triangle's harmonics 2 .. 7 against its first, as a real DFAM's (Osc 1, then the Sub's an octave under it) */
static int tri_check(void) {
    static const double want[6] = { -36, -22, -44, -32, -49, -38 };
    int bad = 0;
    for (int sub = 0; sub < 2; sub++) {
        static moono_t m; static float x[44100 + BLOCK];
        moono_init(&m, SR, 1);
        static const char *const kv[][2] = { { "filter", "Linear" }, { "cutoff", "1" }, { "emphasis", "0" }, { "contour", "0" }, { "drive", "0" }, { "age", "0" },
            { "osc2_lvl", "0" }, { "osc1_wave", "Tri" }, { "a_sustain", "1" } };
        for (size_t i = 0; i < sizeof kv / sizeof kv[0]; i++) if (!moono_set_by_key(&m, kv[i][0], kv[i][1])) { printf("FAIL: no %s\n", kv[i][0]); return 1; }
        if (sub) { moono_set_by_key(&m, "osc1_lvl", "0"); moono_set_by_key(&m, "sub_lvl", "0.8"); moono_set_by_key(&m, "sub_wave", "Tri -1"); }
        moono_note_on(&m, 57, 100);
        for (int i = 0; i < 44100; i += BLOCK) moono_render(&m, x + i, BLOCK);
        double a[8];
        for (int h = 1; h < 8; h++) {
            double p = 0, q = 0;
            for (int i = 0; i < 22050; i++) { const double w = 0.5 - 0.5 * cos(2 * M_PI * i / 22050), t = 2 * M_PI * h * (sub ? 110.0 : 220.0) * i / SR; p += w * x[i + 22050] * cos(t); q += w * x[i + 22050] * sin(t); }
            a[h] = 10 * log10(p * p + q * q + 1e-30);
        }
        printf("triangle, %s: harmonics", sub ? "Sub" : "Osc 1");
        for (int h = 2; h < 8; h++) { const double d = a[h] - a[1]; const int ok = fabs(d - want[h - 2]) < 3.0; printf(" %.0f%s", d, ok ? "" : "(!)"); bad += !ok; }
        printf("\n");
    }
    if (bad) printf("FAIL: the triangle isn't the DFAM's\n");
    return bad != 0;
}

/* a square as a Grandmother's, against a perfect one: a low note's fundamental whole (its tops flat), the edges a little round;
 * Osc 1, Osc 2, the Sub (an octave or two under the note) */
static int square_check(void) {
    int bad = 0;
    for (int src = 0; src < 3; src++) {
        static moono_t m; static float x[88200 + BLOCK];
        moono_init(&m, SR, 1);
        static const char *const kv[][2] = { { "cutoff", "1" }, { "emphasis", "0" }, { "contour", "0" }, { "drive", "0" }, { "age", "0" }, { "osc1_lvl", "0" },
            { "osc2_lvl", "0" }, { "sub_lvl", "0" }, { "osc1_wave", "Square" }, { "osc2_wave", "Square" }, { "osc2_tune", "0.5" }, { "keytrack", "0" }, { "a_sustain", "1" } };
        for (size_t i = 0; i < sizeof kv / sizeof kv[0]; i++) if (!moono_set_by_key(&m, kv[i][0], kv[i][1])) { printf("FAIL: no %s\n", kv[i][0]); return 1; }
        moono_set_by_key(&m, src == 0 ? "osc1_lvl" : src == 1 ? "osc2_lvl" : "sub_lvl", "0.8");
        if (src == 2) moono_set(&m, MP_SUB_WAVE, 0);
        moono_note_on(&m, src == 2 ? 45 : 33, 100);
        for (int i = 0; i < 88200; i += BLOCK) moono_render(&m, x + i, BLOCK);
        const int h[4] = { 1, 3, 9, 181 }; double a[4];         /* 55 Hz; the last, 9955 Hz */
        for (int k = 0; k < 4; k++) {
            double p = 0, q = 0;
            for (int i = 0; i < 44100; i++) { const double w = 0.5 - 0.5 * cos(2 * M_PI * i / 44100), t = 2 * M_PI * 55.0 * h[k] * i / SR; p += w * x[i + 44100] * cos(t); q += w * x[i + 44100] * sin(t); }
            a[k] = 10 * log10(p * p + q * q + 1e-30) + 20 * log10(h[k]);
        }
        const double lo = a[0] - a[2], hi = a[3] - a[2]; const int ok = fabs(lo) < 0.2 && hi < -6.0 && hi > -9.0;
        printf("square, %s: 55 Hz %.2f dB, 10 kHz %.1f%s\n", src == 0 ? "Osc 1" : src == 1 ? "Osc 2" : "Sub", lo, hi, ok ? "" : " (!)"); bad += !ok;
    }
    if (bad) printf("FAIL: the square isn't the Grandmother's\n");
    return bad != 0;
}

/* a note let go, and one with no sustain: half way down when the knob says, then silent, as a Mother-32's (not a long faint tail) */
static int ending_check(void) {
    int bad = 0;
    for (int dec = 0; dec < 2; dec++) {
        static moono_t m; static float x[88200 + BLOCK];
        moono_init(&m, SR, 1);
        static const char *const kv[][2] = { { "cutoff", "1" }, { "contour", "0" }, { "age", "0" }, { "osc2_lvl", "0" }, { "sub_lvl", "0" }, { "noise_lvl", "0" }, { "osc1_wave", "Square" } };
        for (size_t i = 0; i < sizeof kv / sizeof kv[0]; i++) if (!moono_set_by_key(&m, kv[i][0], kv[i][1])) { printf("FAIL: no %s\n", kv[i][0]); return 1; }
        moono_set(&m, MP_A_SUSTAIN, dec ? 0.0f : 1.0f); moono_set(&m, dec ? MP_A_DECAY : MP_A_RELEASE, 0.5f);
        const int t0 = dec ? 0 : 44160;
        moono_note_on(&m, 69, 100);
        for (int i = 0; i < 88200; i += BLOCK) { if (!dec && i == t0) moono_note_off(&m, 69); moono_render(&m, x + i, BLOCK); }
        double top = 0, half = 0, gone = 0;
        for (int i = t0; i + 200 < 88200; i += 100) {    /* 440 Hz, two cycles at a time */
            double e = 0; for (int k = 0; k < 200; k++) e += (double)x[i + k] * x[i + k]; e = sqrt(e / 200);
            if (e > top) top = e;
            if (e > top * 0.5) half = (i - t0) / 44.1;
            if (e > top * 0.01) gone = (i - t0) / 44.1;
        }
        const int ok = half > 40 && half < 80 && gone < 3.6 * half;
        printf("%s 5: half at %.0f ms, 1 %% at %.0f%s\n", dec ? "Decay" : "Release", half, gone, ok ? "" : " (!)"); bad += !ok;
    }
    if (bad) printf("FAIL: notes don't end as a Mother-32's\n");
    return bad != 0;
}

static int check(void) {
    static const char *waves[] = { "Saw", "Square", "Tri", "Pulse" };
    static const char *oss[] = { "1x", "2x", "4x" };
    static const char *filters[] = { "Linear", "Pair", "Stages" };

    if (tri_check() || square_check() || ending_check()) return 1;
    printf("Aliasing: C7 (2093 Hz), filter open; energy off the harmonic series, dB re fundamental:\n"
           "full band / below 15 kHz\n");
    printf("  %-7s %-7s", "filter", "wave");
    for (int o = 0; o < 3; o++) printf(" %14s", oss[o]);
    printf("\n");
    for (int f = 0; f < 3; f++)
        for (int w = 0; w < 4; w++) {
            printf("  %-7s %-7s", filters[f], waves[w]);
            for (int o = 0; o < 3; o++) {
                double b15, full = alias_db(waves[w], oss[o], filters[f], &b15);
                printf("  %6.1f/%6.1f", full, b15);
            }
            printf("\n");
        }

    printf("\nSelf-oscillation, keytrack 100%%, C2..C6: pitch, tracking error re C2 (cents), level\n");
    for (int f = 0; f < 3; f++) for (int o = 0; o < 2; o++) selfosc_track(filters[f], oss[o + 1]);

    printf("\nCPU on this machine, us per 128-frame block (budget on Move: %.0f us)\n", BLOCK_US);
    for (int f = 0; f < 3; f++) {
        printf("  %-7s", filters[f]);
        for (int o = 0; o < 3; o++) {
            char a[32], b[32];
            snprintf(a, sizeof a, "filter=%s", filters[f]); snprintf(b, sizeof b, "oversample=%s", oss[o]);
            char *args[] = { a, b };
            printf("  %s %6.2f", oss[o], bench_us(2, args, 20.0f));
        }
        printf("\n");
    }
    {
        char *args[] = { "filter=Stages", "oversample=2x", "passes=One" };
        printf("  Stages 2x, one pass (the table above uses two): %6.2f\n", bench_us(3, args, 20.0f));
    }

    /* denormals: render long silence after a note; must cost what playing costs */
    {
        static moono_t m;
        moono_init(&m, SR, 3);
        float out[BLOCK];
        moono_note_on(&m, 48, 100);
        for (int b = 0; b < 3000; b++) moono_render(&m, out, BLOCK);
        moono_note_off(&m, 48);
        for (int b = 0; b < 200000; b++) moono_render(&m, out, BLOCK);   /* ~10 minutes */
        struct timespec t0, t1;
        clock_gettime(CLOCK_MONOTONIC, &t0);
        for (int b = 0; b < 10000; b++) moono_render(&m, out, BLOCK);
        clock_gettime(CLOCK_MONOTONIC, &t1);
        double us = ((t1.tv_sec - t0.tv_sec) * 1e9 + (t1.tv_nsec - t0.tv_nsec)) / 1e3 / 10000;
        printf("  after 10 min of silence (default settings): %6.2f us/block, last sample %g\n", us, out[BLOCK - 1]);
    }
    return 0;
}

/* ---- main ----------------------------------------------------------------------------------- */

int main(int argc, char **argv) {
    if (argc < 2) {
        fprintf(stderr, "usage: render <sweep|reso|selfosc|drive|bass|lead|alias> [key=value ...] [-o out.wav]\n"
                        "       render analyze file.wav [f0] [start_s] [len_s]\n"
                        "       render diff a.wav b.wav\n"
                        "       render check\n"
                        "       render bench [key=value ...]\n");
        return 2;
    }
    if (!strcmp(argv[1], "check")) return check();
    if (!strcmp(argv[1], "bench")) {
        double us = bench_us(argc - 2, argv + 2, 30.0f);
        printf("%.2f us per block (%.2f %% of a %.0f us block on this machine)\n", us, 100 * us / BLOCK_US, BLOCK_US);
        return 0;
    }
    if (!strcmp(argv[1], "diff") && argc >= 4) {   /* how far apart two renders are */
        int na, nb, sa, sb;
        float *a = wav_read(argv[2], &na, &sa), *b = wav_read(argv[3], &nb, &sb);
        if (!a || !b) return 1;
        int n = na < nb ? na : nb;
        double e = 0, d = 0;
        for (int i = 0; i < n; i++) { e += (double)a[i] * a[i]; d += (double)(a[i] - b[i]) * (a[i] - b[i]); }
        printf("difference %.1f dB re the first\n", 10 * log10((d + 1e-30) / (e + 1e-30)));
        return 0;
    }
    if (!strcmp(argv[1], "analyze")) {
        if (argc < 3) return 2;
        int n, sr;
        float *x = wav_read(argv[2], &n, &sr);
        if (!x) return 1;
        double f0 = argc > 3 ? atof(argv[3]) : 0;
        int start = argc > 4 ? (int)(atof(argv[4]) * sr) : 0;
        int len = argc > 5 ? (int)(atof(argv[5]) * sr) : n - start;
        if (start + len > n) len = n - start;
        analysis_t r;
        if (!analyze(x + start, len, sr, f0, &r)) { fprintf(stderr, "too short\n"); return 1; }
        print_analysis(&r);
        return 0;
    }

    const char *outp = NULL;
    char name[64];
    snprintf(name, sizeof name, "%s.wav", argv[1]);
    int nargs = 0;
    char *args[64];
    for (int i = 2; i < argc && nargs < 64; i++) {
        if (!strcmp(argv[i], "-o") && i + 1 < argc) outp = argv[++i];
        else args[nargs++] = argv[i];
    }
    ctx_t c = {0};
    moono_init(&c.m, SR, 1);
    if (!scenario(&c, argv[1], nargs, args)) { fprintf(stderr, "unknown scenario %s\n", argv[1]); return 2; }
    float peak = 0;
    for (int i = 0; i < c.n; i++) if (fabsf(c.buf[i]) > peak) peak = fabsf(c.buf[i]);
    if (!wav_write(outp ? outp : name, c.buf, c.n, (int)SR)) return 1;
    printf("%s: %.2f s, peak %.1f dBFS\n", outp ? outp : name, c.n / SR, 20 * log10(peak + 1e-12));
    free(c.buf);
    return 0;
}
