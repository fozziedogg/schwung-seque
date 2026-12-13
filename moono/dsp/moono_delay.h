/* moono_delay: Moono's own stereo delay, after the VCA. Modelled on the kind in a Moog Matriarch:
 * two bucket-brigade lines, dark, each repeat darker than the last, thickening and finally
 * self-oscillating as the feedback goes up, the pitch bending (never clicking) when the time
 * moves. Few controls (params.h DLY_*): Time (free 35 ms .. 2 s, or synced), Feedback, Tone,
 * L:R (left against right; Ping Pong), Mix (Blend: dry fades as wet comes in; Send: dry stays).
 *
 * Plain C11, no allocation: the buffers are in the struct (MDLY_LEN a side, ~2 MB), so put it in
 * something allocated once (the plugin's instance), not on the stack. Realtime safe. */
#ifndef MOONO_DELAY_H
#define MOONO_DELAY_H
#include <stdint.h>

#define MDLY_LEN   (1 << 18)        /* 5.9 s at 44.1 kHz: a synced bar at 60 BPM (4 s) fits */
#define MDLY_MIN_S 0.035f           /* Time free: 35 ms .. 2 s, exponential */
#define MDLY_MAX_S 2.0f
#define MDLY_NDIVS 15               /* Time synced: 1/32 .. 1 bar (beats in moono_delay.c) */
#define MDLY_NRATIOS 7              /* Space synced: left against right, 1/2 .. 2 */

#define MDLY_AP 256                 /* the diffusers' buffers (samples; up to ~5.8 ms at 44.1k) */

typedef struct {
    float aa1, aa2, rec;            /* the bucket brigade's filters: in (two poles), out (one) */
    float hp_x, hp_y, tone;         /* the feedback path: low cut, then Tone's low pass */
    float d, dv;                    /* the delay in samples as it glides (< 0: not started); its speed */
    float drift, drift_to;          /* a slow wander of the time, -1..1 */
    int   drift_n;                  /* samples to its next target */
    uint32_t rng;
    float env, env_s;               /* the compander's lag: the level, quick, and it slowed */
    float dc_x, dc_y;               /* warmth: the DC its even harmonics leave, blocked */
    float body;                     /* warmth: the low mids, lifted on the way out */
    float wc, ws;                   /* wow: a slow sine (a rotating pair: no sinf a sample) */
    float ap[2][MDLY_AP];           /* diffusion: two short allpasses */
    int   ap_i[2];
} mdly_line_t;

typedef struct {
    float sr;
    uint32_t w;                     /* write position */
    mdly_line_t ln[2];              /* 0 left, 1 right */
    float s_fb, s_dry, s_wet;       /* smoothed gains */
    float s_tone;                   /* Tone as it glides (< 0: not started): turning it never zips */
    float buf[2][MDLY_LEN];
} moono_delay_t;

void  moono_delay_init(moono_delay_t *d, float sample_rate, uint32_t seed);
/* in: mono (Moono's output); l, r: stereo out (may not alias in). p: the engine's parameters
 * (moono_t p[], engine units), bpm: the host's tempo (for Sync). */
void  moono_delay_process(moono_delay_t *d, const float *p, float bpm, const float *in, float *l, float *r, int n);
/* the two times it is heading for, in seconds (for tests and pictures) */
float moono_delay_space_log2(float s);   /* Space synced: -1..1 -> log2 of the left/right ratio */
void  moono_delay_times(const float *p, float bpm, float *t_left, float *t_right);
extern const float MDLY_DIVS[MDLY_NDIVS];       /* beats */
extern const float MDLY_RATIOS[MDLY_NRATIOS];
#endif
