#include "moono_delay.h"
#include "params.h"

#include <math.h>
#include <string.h>

#ifndef M_PI
#define M_PI 3.14159265358979323846
#endif

/* Time synced: 1/32, 1/16T, 1/16, 1/8T, 1/16D, 1/8, 1/4T, 1/8D, 1/4, 1/2T, 1/4D, 1/2, 1/1T, 1/2D, 1 bar */
const float MDLY_DIVS[MDLY_NDIVS] = { 0.125f, 1.0f / 6.0f, 0.25f, 1.0f / 3.0f, 0.375f, 0.5f, 2.0f / 3.0f,
                                      0.75f, 1.0f, 4.0f / 3.0f, 1.5f, 2.0f, 8.0f / 3.0f, 3.0f, 4.0f };
/* Space synced: the left line's time against the right's */
const float MDLY_RATIOS[MDLY_NRATIOS] = { 0.5f, 2.0f / 3.0f, 0.75f, 1.0f, 4.0f / 3.0f, 1.5f, 2.0f };

static inline float clampf(float x, float lo, float hi) { return x < lo ? lo : x > hi ? hi : x; }
static inline float onepole(float hz, float sr) { return 1.0f - expf(-2.0f * (float)M_PI * hz / sr); }
static inline uint32_t xs(uint32_t *s) { uint32_t x = *s; x ^= x << 13; x ^= x >> 17; x ^= x << 5; return *s = x; }
static inline float rnd(uint32_t *s) { return (float)(xs(s) >> 8) * (1.0f / 8388608.0f) - 1.0f; }   /* -1..1 */

/* a soft, bounded curve (a BBD's compander and its feedback running out of headroom): close to
 * linear under ~0.5, never past +-1.5, so full feedback rings and sings instead of exploding */
static inline float sat(float x) {
    x *= (1.0f / 1.5f);
    if (x > 3.0f) x = 3.0f; else if (x < -3.0f) x = -3.0f;
    return 1.5f * x * (27.0f + x * x) / (27.0f + 9.0f * x * x);
}

/* Space synced: in steps, the musical ratios only (the left echo 1/2 .. 2x the time; the time
 * glides to each, so a step never jumps). Free, it is smooth: 2^s. s -1..1 -> log2 */
float moono_delay_space_log2(float s) {
    const float step = 2.0f / (MDLY_NRATIOS - 1);
    int i = (int)lroundf((s + 1.0f) / step);
    if (i < 0) i = 0;
    if (i > MDLY_NRATIOS - 1) i = MDLY_NRATIOS - 1;
    return log2f(MDLY_RATIOS[i]);
}

void moono_delay_times(const float *p, float bpm, float *tl, float *tr) {
    float t;
    const int synced = p[MP_DLY_SYNC] >= 0.5f;
    if (synced) {
        int i = (int)(p[MP_DLY_TIME] * MDLY_NDIVS);
        i = i < 0 ? 0 : i >= MDLY_NDIVS ? MDLY_NDIVS - 1 : i;
        t = 60.0f / (bpm > 20.0f ? bpm : 20.0f) * MDLY_DIVS[i];
    } else t = MDLY_MIN_S * powf(MDLY_MAX_S / MDLY_MIN_S, clampf(p[MP_DLY_TIME], 0.0f, 1.0f));
    float s = clampf((p[MP_DLY_SPACE] - 0.5f) * 2.0f, -1.0f, 1.0f), ratio;
    if (synced) ratio = exp2f(moono_delay_space_log2(s));       /* in steps: the ratios */
    else ratio = exp2f(s);                                      /* 1/2 .. 2, smooth */
    *tl = t * ratio;
    *tr = t;
}

/* the diffusers' lengths (ms), each line its own: a smear, never a pitch */
static const float AP_MS[2][2] = { { 2.9f, 4.7f }, { 3.4f, 5.3f } };

/* warmth: a soft curve set a little off centre, so it bends one side of the wave more than the
 * other (a 2nd harmonic, some 3rd), even at a normal level. Compressive (never steeper than its
 * small-signal slope, which is set back to 1), so it never adds feedback: sat() bounds the rest. */
static inline float soft3(float x) { x = x > 3.0f ? 3.0f : x < -3.0f ? -3.0f : x; return x * (27.0f + x * x) / (27.0f + 9.0f * x * x); }
static inline float warm(float x, float b, float norm) { return (soft3(x + b) - soft3(b)) * norm; }

static inline float allpass(float *b, int *idx, int len, float g, float x) {
    float z = b[*idx];
    float v = x + g * z;
    b[*idx] = v;
    if (++*idx >= len) *idx = 0;
    return z - g * v;
}

void moono_delay_init(moono_delay_t *d, float sr, uint32_t seed) {
    memset(d, 0, sizeof *d);
    d->sr = sr;
    d->s_tone = -1.0f;
    for (int i = 0; i < 2; i++) {
        d->ln[i].d = -1.0f;
        d->ln[i].rng = (seed ? seed : 1u) * 2654435761u + 977u * (uint32_t)(i + 1);
        d->ln[i].wc = i ? 0.0f : 1.0f; d->ln[i].ws = i ? 1.0f : 0.0f;   /* the sides' wow a quarter apart */
    }
}

/* 4-point Hermite between buffer samples: smooth enough that a moving read (the time gliding)
 * bends the pitch without the grit of linear interpolation */
static inline float hermite(const float *b, float pos) {
    int i = (int)floorf(pos);
    float f = pos - (float)i;
    const uint32_t m = MDLY_LEN - 1;
    float y0 = b[(uint32_t)(i - 1) & m], y1 = b[(uint32_t)i & m], y2 = b[(uint32_t)(i + 1) & m], y3 = b[(uint32_t)(i + 2) & m];
    float c1 = 0.5f * (y2 - y0), c2 = y0 - 2.5f * y1 + 2.0f * y2 - 0.5f * y3, c3 = 0.5f * (y3 - y0) + 1.5f * (y1 - y2);
    return ((c3 * f + c2) * f + c1) * f + y1;
}

static void process_chunk(moono_delay_t *d, const float *p, float bpm, const float *in, float *l, float *r, int n);

/* Tone moves filters, the diffusion and the warmth together: it glides (~25 ms), and what it
 * sets is worked out again every 16 samples, so a turned knob is smooth, never a zipper. */
#define MDLY_CHUNK 16
void moono_delay_process(moono_delay_t *d, const float *p, float bpm, const float *in, float *l, float *r, int n) {
    float q[MP_COUNT];
    memcpy(q, p, sizeof q);
    const float target = q[MP_DLY_TONE];
    if (d->s_tone < 0.0f) d->s_tone = target;
    const float a = 1.0f - expf(-(float)MDLY_CHUNK / (0.025f * d->sr));
    for (int done = 0; done < n; done += MDLY_CHUNK) {
        int k = n - done < MDLY_CHUNK ? n - done : MDLY_CHUNK;
        d->s_tone += (target - d->s_tone) * a;
        q[MP_DLY_TONE] = d->s_tone;
        process_chunk(d, q, bpm, in + done, l + done, r + done, k);
    }
}

static void process_chunk(moono_delay_t *d, const float *p, float bpm, const float *in, float *l, float *r, int n) {
    const float sr = d->sr;
    float t[2];
    moono_delay_times(p, bpm, &t[0], &t[1]);
    const int ping = p[MP_DLY_PING] >= 0.5f, send = p[MP_DLY_MODE] >= 0.5f;

    /* the bucket brigade's own filters follow its clock: a longer time is a slower clock, so a
     * darker line (as on any BBD: 35 ms bright, a second and more muffled, never mud). Gentle:
     * Tone, in the loop, is what darkens each repeat most */
    /* Tone, centred (0.5): the centre a light touch (open, a little warm); down, darker, softer,
     * blurred and warmer; up, brighter and crisp. tone_c -1 .. 1 */
    const float tone_c = clampf(p[MP_DLY_TONE] * 2.0f - 1.0f, -1.0f, 1.0f);
    const float tone_d = fmaxf(0.0f, -tone_c);                   /* how far darker */
    float a_bbd[2], dt[2];
    const int first = d->ln[0].d < 0.0f;
    for (int i = 0; i < 2; i++) {
        /* bright Tone opens them too (x1 at the centre and darker, ~x3 full bright): a bright
         * repeat keeps its edge */
        float tb = fmaxf(0.0f, tone_c);
        /* (seque 0.4.2: open at the centre, ~12 kHz at 330 ms, so the repeats keep their air;
         * darker Tone closes them too, to ~0.4x) */
        a_bbd[i] = onepole(fminf(clampf(4200.0f / t[i], 4000.0f, 15000.0f)
                                 * (tone_c < 0.0f ? exp2f(-1.3f * tone_d) : exp2f(1.2f * tb * tb)), 0.42f * sr), sr);
        /* dimension: the sides never quite together (left a little late, right a little early,
         * 0.6 %, at most 5 ms): the first echo near the middle, each pass further apart, so
         * the repeats open out wider and further back around a centred dry note */
        float off = fminf(0.006f * t[i], 0.005f);
        /* (less the short diffusers' own delay: they always run, so every pass lands on time) */
        const float ap_d = (float)((int)(AP_MS[i][0] * 0.001f * sr) + (int)(AP_MS[i][1] * 0.001f * sr));
        dt[i] = clampf((t[i] + (i ? -off : off)) * sr - ap_d, 4.0f, (float)(MDLY_LEN - 8));
        if (d->ln[i].d < 0.0f) d->ln[i].d = dt[i];               /* (the first block: there at once) */
    }
    /* warmth (as a BBD colours each pass): full dark, none bright; with it, a lower low cut */
    const float warmth = tone_c < 0.0f ? 0.2f + 0.8f * tone_d : 0.2f * (1.0f - tone_c);   /* 0.2 at the centre */
    const float a_hp = onepole(90.0f - 30.0f * warmth, sr);      /* repeats keep out of the bass: 90 .. 60 Hz */
    const float a_dc = onepole(8.0f, sr);
    const float a_body = onepole(320.0f, sr);                    /* the low mids, +~2 dB warm (on the way out) */
    const float lift = 0.28f * warmth;
    const float w_bias = 0.2f * warmth;                          /* the curve's offset: how warm */
    const float w_norm = 1.0f / ((soft3(w_bias + 1e-3f) - soft3(w_bias - 1e-3f)) / 2e-3f);   /* its slope there, back to 1 */
    /* Tone's low pass, at the line's input: every echo through it once more than the last, the
     * first one too (so Tone shapes them all) */
    const float a_tone = onepole(fminf(tone_c < 0.0f ? 10000.0f * powf(450.0f / 10000.0f, tone_d)   /* 10 kHz at the centre, */
                                                     : 10000.0f * powf(2.0f, tone_c), 0.45f * sr), sr);   /* 450 Hz .. 20 kHz */
    const float fb = 1.2f * clampf(p[MP_DLY_FDBK], 0.0f, 1.0f);   /* past ~0.83 it holds, then sings */
    /* Each repeat comes back rounder than it went in (a BBD's compander, a tape's softness): the
     * compander's lag dips an attack's first few ms, two short allpasses smear it. Tone sets how
     * much: dark, soft and blurred; bright, the edge kept. Never a boost, so never unstable. */
    const float kd = clampf(tone_d / 0.8f, 0.0f, 1.0f), dark = kd * sqrtf(kd);   /* none at the centre and up, all at -4 */
    const float soft = 0.46f * dark;                             /* the lag's depth */
    const float g_ap = 0.315f * dark;                            /* the diffusion */
    const float a_ea = onepole(1.0f / (2.0f * (float)M_PI * 0.0003f), sr);   /* level: 0.3 ms up, */
    const float a_er = onepole(1.0f / (2.0f * (float)M_PI * 0.06f), sr);     /* 60 ms down, */
    const float a_es = onepole(1.0f / (2.0f * (float)M_PI * 0.002f), sr);    /* the lag: 2 ms */
    int ap_len[2][2];
    for (int i = 0; i < 2; i++) for (int j = 0; j < 2; j++) {
        int L = (int)(AP_MS[i][j] * 0.001f * sr);
        ap_len[i][j] = L < 1 ? 1 : L > MDLY_AP ? MDLY_AP : L;
    }
    const float mix = clampf(p[MP_DLY_MIX], 0.0f, 1.0f);
    const float dry = send ? 1.0f : cosf(mix * (float)M_PI * 0.5f);
    const float wet = send ? mix : sinf(mix * (float)M_PI * 0.5f);
    const float a_s = 1.0f - expf(-1.0f / (0.02f * sr));          /* gains: 20 ms */
    const float a_d = 1.0f - expf(-1.0f / (0.25f * sr));          /* the time: glides (bends) over ~0.25 s, */
    const float a_v = 1.0f - expf(-1.0f / (0.03f * sr));          /* the bend easing in and out (~30 ms) */
    const float a_w = 1.0f - expf(-1.0f / (0.7f * sr));           /* the wander's own smoothing */
    const float wow_w[2] = { 2.0f * (float)M_PI * 0.41f / sr, 2.0f * (float)M_PI * 0.53f / sr };
    const float wow_d = (0.0004f + 0.0008f * 0.5f * (t[0] + t[1])) * sr;   /* samples */
    if (first) { d->s_fb = fb; d->s_dry = dry; d->s_wet = wet; }  /* (no fade in at load) */

    for (int k = 0; k < n; k++) {
        d->s_fb += (fb - d->s_fb) * a_s;
        d->s_dry += (dry - d->s_dry) * a_s;
        d->s_wet += (wet - d->s_wet) * a_s;
        float y[2];
        for (int i = 0; i < 2; i++) {
            mdly_line_t *ln = &d->ln[i];
            float want = clampf((dt[i] - ln->d) * a_d, -0.5f, 0.5f);   /* at most half a sample a sample: */
            ln->dv += (want - ln->dv) * a_v;                     /* a big jump bends, at most a fifth-ish, */
            ln->d += ln->dv;                                     /* and the bend itself eases in (no corner) */
            if (--ln->drift_n <= 0) { ln->drift_to = rnd(&ln->rng); ln->drift_n = (int)(sr * (0.6f + 0.5f * (rnd(&ln->rng) + 1.0f))); }
            ln->drift += (ln->drift_to - ln->drift) * a_w;
            /* wow: each side its own slow sine (0.41, 0.53 Hz), 0.4 ms + 0.08 % deep: the sides
             * gently chorus against each other, a few cents at most */
            float rot = wow_w[i], c0 = ln->wc;
            ln->wc = c0 - rot * ln->ws; ln->ws = ln->ws + rot * ln->wc;    /* (stable: the 'magic circle') */
            float dd = ln->d * (1.0f + 0.0015f * ln->drift) + wow_d * ln->ws;   /* +-0.15 % wander, and the wow */
            float v = hermite(d->buf[i], (float)d->w - dd);
            ln->rec += (v - ln->rec) * a_bbd[i];                 /* the output's reconstruction filter */
            ln->body += (ln->rec - ln->body) * a_body;
            y[i] = ln->rec + lift * ln->body;
        }
        const float x = in[k];
        for (int i = 0; i < 2; i++) {
            mdly_line_t *ln = &d->ln[i];
            float src = ping ? y[1 - i] : y[i];                  /* Ping Pong: each line feeds the other */
            float h = src - ln->hp_x + (1.0f - a_hp) * ln->hp_y; /* one-pole high pass */
            ln->hp_x = src; ln->hp_y = h;
            float v = (ping && i == 1 ? 0.0f : x) + d->s_fb * h + 1e-20f;   /* Ping Pong: in on the left */
            ln->tone += (v - ln->tone) * a_tone;                 /* Tone: the new note and the repeats */
            v = ln->tone;
            /* the compander's lag: the level jumps at an attack, its slowed copy follows */
            float a = fabsf(v);
            ln->env += (a - ln->env) * (a > ln->env ? a_ea : a_er);
            ln->env_s += (ln->env - ln->env_s) * a_es;
            float g = (ln->env_s + 1e-6f) / (ln->env + 1e-6f);
            v *= 1.0f - soft * (1.0f - (g < 1.0f ? g : 1.0f));
            /* (always run: at no diffusion still a few ms' delay, so switching them would jump) */
            v = allpass(ln->ap[0], &ln->ap_i[0], ap_len[i][0], g_ap, v);
            v = allpass(ln->ap[1], &ln->ap_i[1], ap_len[i][1], g_ap, v);
            if (warmth > 0.001f) v += warmth * (warm(v, w_bias, w_norm) - v);   /* each pass a little warmer */
            float hdc = v - ln->dc_x + (1.0f - a_dc) * ln->dc_y; /* (and no DC from it) */
            ln->dc_x = v; ln->dc_y = hdc; v = hdc;
            v = sat(v);
            ln->aa1 += (v - ln->aa1) * a_bbd[i];                 /* the anti-alias filter: two poles */
            ln->aa2 += (ln->aa1 - ln->aa2) * a_bbd[i];
            d->buf[i][d->w] = ln->aa2;
        }
        d->w = (d->w + 1) & (MDLY_LEN - 1);                      /* (wrapped: a float position stays exact) */
        /* the echoes' own ceiling: clear at a normal level, singing at full Feedback stays under
         * full scale (an open line keeps its peaks) */
        const float yl = 0.95f * soft3(y[0] * (1.0f / 0.95f)), yr = 0.95f * soft3(y[1] * (1.0f / 0.95f));
        l[k] = x * d->s_dry + yl * d->s_wet;
        r[k] = x * d->s_dry + yr * d->s_wet;
    }
}
