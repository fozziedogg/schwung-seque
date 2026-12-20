/* Native tests for the sequencer engine's timing. Build: scripts/test.sh */
#include <math.h>
#include <stdlib.h>
#include <stdio.h>
#include <string.h>

#include "../../src/dsp/engine.h"

static int failures = 0;
#define CHECK(cond) do { if (!(cond)) { failures++; \
    fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond); } } while (0)

#define SR 44100
#define BLOCK 128

/* Every packet the host accepted, stamped with the sample time of its block. */
typedef struct { uint8_t p[4]; long t; } wire_t;
static wire_t wire[200000];
static int nwire = 0;
static long now_samples = 0;
static int per_block_limit = 1 << 30, sent_this_block = 0;   /* real Move: 20 per block */
static int fake_send(const uint8_t *p, int len) {
    if (len != 4 || nwire >= (int)(sizeof wire / sizeof wire[0])) return 0;
    if (sent_this_block >= per_block_limit) return 0;
    sent_this_block++;
    memcpy(wire[nwire].p, p, 4);
    wire[nwire].t = now_samples;
    nwire++;
    return 4;
}

static midi_out_t out;
static engine_t eng;

static void reset(int src) {
    nwire = 0; now_samples = 0; per_block_limit = 1 << 30;
    mo_init(&out, fake_send);
    eng_init(&eng, &out, SR);
    eng_set_source(&eng, src);
    const int32_t n60 = 60;
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, &n60, 1);
}

/* Every step of every track one full step long (the old "gate 100%"). */
static void full_gates(void) {
    for (int t = 0; t < ENG_TRACKS; t++)
        for (int i = 0; i < ENG_MAX_STEPS; i++) eng.tracks[t].steps[i].len32 = 2;   /* a 1/16 = one step at 1/16 */
}

static void run_blocks(int n) {
    for (int i = 0; i < n; i++) {
        eng_block(&eng, BLOCK, 120.0f);
        sent_this_block = 0;
        mo_pump(&out);
        now_samples += BLOCK;
    }
}

static int count_type(uint8_t status_hi) {
    int c = 0;
    for (int i = 0; i < nwire; i++) if ((wire[i].p[1] & 0xF0) == status_hi && wire[i].p[1] < 0xF0) c++;
    return c;
}
static int count_byte(uint8_t b) {
    int c = 0;
    for (int i = 0; i < nwire; i++) if (wire[i].p[1] == b) c++;
    return c;
}

static void test_internal_timing(void) {
    reset(ENG_SRC_INTERNAL);
    eng_set_bpm10(&eng, 1200);
    eng_play(&eng, 1);
    run_blocks(SR * 60 / BLOCK);                 /* one minute */
    /* 120 BPM, 1/16 steps = 8 per second = 480 per minute. */
    CHECK(abs((int)eng.steps_fired - 480) <= 1);

    /* MIDI leaves once per block, so each note-on is stamped at the start of
     * the block its ideal time falls in: error in (-BLOCK, 0] samples.
     * Jitter is the spread of that error; it must stay within one block,
     * and must not grow over the minute (no drift). */
    double step = SR * 60.0 / (120.0 * 4.0);
    int k = 0;
    double lo = 1e9, hi = -1e9;
    for (int i = 0; i < nwire; i++) {
        if ((wire[i].p[1] & 0xF0) != 0x90) continue;
        double err = wire[i].t - k * step;
        if (err < lo) lo = err;
        if (err > hi) hi = err;
        CHECK(err >= -BLOCK && err <= 0);
        k++;
    }
    CHECK(hi - lo <= BLOCK);
    printf("internal: %d note-ons, jitter %.0f samples (%.2f ms), error %.0f..%.0f\n",
           k, hi - lo, (hi - lo) * 1000.0 / SR, lo, hi);

    /* Gates close every note: at most the current one is open. */
    CHECK(mo_open_count(&out) <= 1);
    CHECK(count_type(0x80) >= k - 1);
}

/* LEN = INF: a drone. Played once, carried on every pass while its step stays
 * INF; other notes / a shorter LEN / off / Stop end it. */
static int ons_of(int note) {
    int c = 0;
    for (int i = 0; i < nwire; i++) if ((wire[i].p[1] & 0xF0) == 0x90 && wire[i].p[3] > 0 && wire[i].p[2] == note) c++;
    return c;
}
static void test_inf_drone(void) {
    reset(ENG_SRC_INTERNAL);
    const int32_t n60 = 60, n62 = 62;
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, &n60, 0);   /* all empty */
    eng_set_loop(&eng, 0, 0, 4);
    eng_set_step(&eng, 0, 0, 100, ENG_LEN_INF, 0, 0, 100, 4, 0, &n60, 1);   /* (ratchets ignored) */
    eng_play(&eng, 1);
    run_blocks(900);                                   /* about 5 passes */
    CHECK(ons_of(60) == 1);
    CHECK(mo_open_count(&out) == 1);
    eng_set_step(&eng, 0, 0, 90, ENG_LEN_INF, 0, 0, 100, 1, 0, &n60, 1);   /* only its velocity: still the same drone */
    run_blocks(400);
    CHECK(ons_of(60) == 1 && mo_open_count(&out) == 1);
    eng_set_step(&eng, 0, 0, 100, ENG_LEN_INF, 0, 0, 100, 1, 0, &n62, 1);   /* another note: the old one stops now */
    run_blocks(1);
    CHECK(mo_open_count(&out) == 0);
    run_blocks(400);
    CHECK(ons_of(62) == 1 && mo_open_count(&out) == 1);
    eng_set_step(&eng, 0, 0, 100, 2, 0, 0, 100, 1, 0, &n62, 1);   /* a timed length: it ends */
    run_blocks(1);
    CHECK(mo_open_count(&out) == 0);
    eng_set_step(&eng, 0, 0, 100, ENG_LEN_INF, 0, 0, 100, 1, 0, &n60, 1);
    run_blocks(400);
    CHECK(mo_open_count(&out) == 1);
    eng_set_loop(&eng, 0, 4, 4);                       /* the loop moves off its step: it stops */
    run_blocks(1);
    CHECK(mo_open_count(&out) == 0);
    eng_set_loop(&eng, 0, 0, 4);
    run_blocks(400);
    CHECK(mo_open_count(&out) == 1);
    eng_play(&eng, 0);                                 /* Stop */
    run_blocks(1);
    CHECK(mo_open_count(&out) == 0 && eng.ngates == 0);
}

/* Euclid PLAY = UP: one note a hit, low to high, running on past the loop. */
/* Euclid SPICE: 0 = the hits as they are; 100 = ghosts, flams and fills on top; the same seed = the same. */
static int euc_spice_run(int amount, int seed, int *vsum) {
    reset(ENG_SRC_INTERNAL);
    const int32_t note = 60, none = 0;
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, &none, 0);
    eng_set_euc_voice(&eng, 0, 0, 5, 16, 0, 100, 1, 6, 0, &note, 1);
    eng_set_euc_voice(&eng, 0, 1, 0, 16, 0, 100, 1, 6, 0, &note, 0);
    eng_set_euc(&eng, 0, 1, EUC_OR);
    eng_set_euc_spice(&eng, 0, amount, seed, 0);
    eng_play(&eng, 1);
    run_blocks((int)(SR * 60.0 / (120.0 * 4.0) * 16 * 4 / BLOCK) - 2);   /* 4 bars */
    int n = 0; *vsum = 0;
    for (int i = 0; i < nwire; i++) if ((wire[i].p[1] & 0xF0) == 0x90 && wire[i].p[3]) { n++; *vsum += wire[i].p[3]; }
    return n;
}
static void test_euc_spice(void) {
    int v0, v1, v2;
    const int plain = euc_spice_run(0, 7, &v0);
    CHECK(plain >= 19 && plain <= 20);                      /* 5 hits a bar, 4 bars */
    CHECK(v0 == plain * 100);
    const int hot = euc_spice_run(100, 7, &v1);
    CHECK(hot > plain);                                     /* ghosts / rolls added */
    CHECK(euc_spice_run(100, 7, &v2) == hot && v2 == v1);   /* repeatable */
}

static void test_euc_play(void) {
    reset(ENG_SRC_INTERNAL);
    const int32_t chord[3] = { 67, 60, 64 }, none = 0;
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, &none, 0);
    eng_set_euc_voice(&eng, 0, 0, 2, 2, 0, 100, 1, 6, 0, chord, 3);   /* every 1/16, a 2-step loop */
    eng_set_euc_voice(&eng, 0, 1, 0, 16, 0, 100, 1, 6, 0, chord, 0);
    eng_set_euc(&eng, 0, 1, EUC_OR);
    eng_set_euc_play(&eng, 0, 0, 1, 1);                /* UP */
    eng_play(&eng, 1);
    run_blocks(260);                                   /* about 6 hits */
    int seq[8], n = 0;
    for (int i = 0; i < nwire && n < 8; i++) if ((wire[i].p[1] & 0xF0) == 0x90 && wire[i].p[3] > 0) seq[n++] = wire[i].p[2];
    CHECK(n >= 5);
    const int want[5] = { 60, 64, 67, 60, 64 };
    for (int k = 0; k < 5 && k < n; k++) CHECK(seq[k] == want[k]);
}

static void test_stop_releases(void) {
    reset(ENG_SRC_INTERNAL);
    full_gates();
    eng_play(&eng, 1);
    run_blocks(10);
    CHECK(mo_open_count(&out) == 1);
    eng_play(&eng, 0);
    run_blocks(1);
    CHECK(mo_open_count(&out) == 0);
    CHECK(eng.ngates == 0);
}

/* After Stop, every played note is released again (~30 ms, ~250 ms later),
 * except one still sounding (a held pad arp); then the sweep is done. */
static void test_stop_sweep(void) {
    reset(ENG_SRC_INTERNAL);
    eng_play(&eng, 1);
    run_blocks(SR / BLOCK);                      /* ~1 s: note 60 played (track 0) */
    eng_play(&eng, 0);
    run_blocks(1);
    const int offs = count_type(0x80);
    run_blocks(SR * 3 / 100 / BLOCK + 2);        /* first sweep */
    CHECK(count_type(0x80) == offs + 1);
    run_blocks(SR / 4 / BLOCK);                  /* second sweep */
    CHECK(count_type(0x80) == offs + 2);
    run_blocks(SR / BLOCK);
    CHECK(count_type(0x80) == offs + 2);         /* then nothing more */
    int ok = 1;
    for (int i = 0; i < nwire; i++) if ((wire[i].p[1] & 0xF0) == 0x80 && (wire[i].p[1] != 0x80 || wire[i].p[2] != 60)) ok = 0;
    CHECK(ok);                                   /* only the note that played, on its channel */
    eng_play(&eng, 1);                           /* played again and stopped: swept again */
    run_blocks(SR / BLOCK);
    eng_play(&eng, 0);
    const int offs2 = count_type(0x80);
    run_blocks(SR / 2 / BLOCK);
    CHECK(count_type(0x80) >= offs2 + 2);
    /* a note still sounding when the sweep comes is left alone */
    reset(ENG_SRC_INTERNAL);
    eng_play(&eng, 1);
    run_blocks(SR / BLOCK);
    eng_play(&eng, 0);
    run_blocks(1);
    eng.gates[eng.ngates++] = (eng_gate_t){ 0, 60, SR * 10, 0, 0 };   /* as if a live arp held it */
    const int offs3 = count_type(0x80);
    run_blocks(SR / 2 / BLOCK);
    CHECK(count_type(0x80) == offs3);
}

static void test_clock_out_internal(void) {
    reset(ENG_SRC_INTERNAL);
    eng.clock_out = 1;
    eng_play(&eng, 1);
    run_blocks(SR / BLOCK);                      /* ~1 s = 2 beats at 120 BPM */
    CHECK(count_byte(0xFA) == 1);
    int f8 = count_byte(0xF8);
    CHECK(f8 >= 47 && f8 <= 49);
    eng_play(&eng, 0);
    run_blocks(1);
    CHECK(count_byte(0xFC) == 1);
}

static void test_follow_move(void) {
    reset(ENG_SRC_FOLLOW);
    eng_play(&eng, 1);                           /* ignored in FOLLOW */
    run_blocks(100);
    CHECK(eng.playing == 0 && count_type(0x90) == 0);

    eng_realtime(&eng, 0xFA);
    eng_realtime(&eng, 0xF8);                    /* first clock after Start = downbeat */
    mo_pump(&out);
    CHECK(eng_track_step(&eng, 0) == 0 && count_type(0x90) == 1);
    for (int i = 0; i < 5; i++) eng_realtime(&eng, 0xF8);
    mo_pump(&out);
    CHECK(eng_track_step(&eng, 0) == 0);
    eng_realtime(&eng, 0xF8);                    /* 7th clock = pulse 6 = step 1 */
    mo_pump(&out);
    CHECK(eng_track_step(&eng, 0) == 1 && count_type(0x90) == 2);

    eng_realtime(&eng, 0xFC);
    mo_pump(&out);
    CHECK(eng.playing == 0 && mo_open_count(&out) == 0);
    CHECK(count_byte(0xF8) == 0);                /* clock out off: nothing forwarded */
}

static void test_follow_join(void) {
    reset(ENG_SRC_FOLLOW);
    eng_join(&eng, 47);                          /* Move already 2 beats in, minus a pulse */
    eng_realtime(&eng, 0xF8);                    /* pulse 48 = step 8 */
    CHECK(eng_track_step(&eng, 0) == 8);
}

static void test_retrigger_not_cut(void) {
    /* Gate 100% on consecutive identical notes: each new note-on must be
     * preceded by the old note's off, and never followed by a stray off
     * before its own gate ends. */
    reset(ENG_SRC_INTERNAL);
    full_gates();
    eng_play(&eng, 1);
    run_blocks(SR / BLOCK);
    int open = 0, ok = 1;
    for (int i = 0; i < nwire; i++) {
        uint8_t t = wire[i].p[1] & 0xF0;
        if (wire[i].p[1] >= 0xF0) continue;
        if (t == 0x90) { if (open) ok = 0; open = 1; }
        if (t == 0x80) { if (!open) ok = 0; open = 0; }
    }
    CHECK(ok);
}

static void test_source_switch_stops(void) {
    reset(ENG_SRC_INTERNAL);
    full_gates();
    eng_play(&eng, 1);
    run_blocks(5);
    eng_set_source(&eng, ENG_SRC_FOLLOW);
    run_blocks(1);
    CHECK(eng.playing == 0 && mo_open_count(&out) == 0);
}

static void test_sixteen_tracks_chords(void) {
    /* Worst case: all 16 tracks, an 8-note chord on every step, gate 100%,
     * for a minute. Nothing may overflow, and every note must be closed. */
    reset(ENG_SRC_INTERNAL);
    full_gates();
    for (int t = 0; t < ENG_TRACKS; t++)
        for (int i = 0; i < 16; i++) {
            int32_t chord[8];
            for (int k = 0; k < 8; k++) chord[k] = 40 + t + k * 3;
            eng_set_step(&eng, t, i, 100, 2, 0, 0, 100, 1, 0, chord, 8);
        }
    eng_play(&eng, 1);
    run_blocks(SR * 60 / BLOCK);
    CHECK(eng.gate_overflows == 0);
    CHECK(out.overflows == 0);
    CHECK(count_type(0x90) == 480 * 128);
    eng_play(&eng, 0);
    run_blocks(400);                             /* let the queue drain */
    CHECK(mo_open_count(&out) == 0);
    CHECK(mo_pending(&out) == 0);
    /* channels: track t plays on channel t */
    int seen[16] = {0};
    for (int i = 0; i < nwire; i++) if ((wire[i].p[1] & 0xF0) == 0x90) seen[wire[i].p[1] & 15] = 1;
    for (int t = 0; t < 16; t++) CHECK(seen[t]);
    printf("16 tracks x 8-note chords: %d packets sent, max queued drained\n", nwire);
}

static void test_mute(void) {
    reset(ENG_SRC_INTERNAL);
    full_gates();
    const int32_t n = 64;
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 3, i, 100, 2, 0, 0, 100, 1, 0, &n, 1);
    eng_play(&eng, 1);
    run_blocks(10);
    CHECK(mo_open_count(&out) == 2);             /* track 0 and track 3 sounding */
    eng_set_mute(&eng, 3, 1);
    run_blocks(1);
    CHECK(mo_open_count(&out) == 1);             /* muting silences at once */
    CHECK(eng_mute_mask(&eng) == (1u << 3));
    int before = count_type(0x90);
    run_blocks(SR / BLOCK);
    int after = 0;
    for (int i = 0; i < nwire; i++) if (wire[i].p[1] == 0x93) after++;
    (void)before;
    CHECK(after == 1);                           /* only the note before the mute */
}

static void test_step_edit(void) {
    reset(ENG_SRC_INTERNAL);
    const int32_t chord[3] = { 60, 64, 67 };
    eng_set_step(&eng, 5, 0, 90, 1, 0, 0, 100, 1, 0, chord, 3);
    CHECK(eng.tracks[5].steps[0].count == 3 && eng.tracks[5].steps[0].vel == 90);
    eng_set_step(&eng, 5, 0, 90, 1, 0, 0, 100, 1, 0, chord, 0);
    CHECK(eng.tracks[5].steps[0].count == 0);
    const int32_t bad[2] = { -1, 200 };
    eng_set_step(&eng, 5, 1, 90, 1, 0, 0, 100, 1, 0, bad, 2);
    CHECK(eng.tracks[5].steps[1].count == 0);
    eng_set_step(&eng, 99, 0, 90, 1, 0, 0, 100, 1, 0, chord, 3);     /* out of range: ignored */
    eng_set_length(&eng, 2, 5);
    CHECK(eng.tracks[2].length == 5);
}

/* How late is the LAST note of a busy downbeat when the host only takes
 * 20 packets per block (Move's MIDI_OUT size, before LEDs take their share)? */
static double busy_downbeat_ms(int tracks, int notes) {
    reset(ENG_SRC_INTERNAL);
    per_block_limit = 20;
    eng_set_step(&eng, 0, 0, 100, 1, 0, 0, 100, 1, 0, NULL, 0);
    for (int t = 0; t < tracks; t++) {
        int32_t chord[8];
        for (int k = 0; k < notes; k++) chord[k] = 40 + t + k * 3;
        eng_set_step(&eng, t, 0, 100, 1, 0, 0, 100, 1, 0, chord, notes);
    }
    eng_play(&eng, 1);
    run_blocks(40);
    long last = 0;
    for (int i = 0; i < nwire; i++) if ((wire[i].p[1] & 0xF0) == 0x90 && wire[i].t > last) last = wire[i].t;
    return last * 1000.0 / SR;
}

static void test_bandwidth(void) {
    double a = busy_downbeat_ms(4, 1), b = busy_downbeat_ms(16, 1),
           c = busy_downbeat_ms(16, 3), d = busy_downbeat_ms(16, 8);
    printf("last note-on of a downbeat at 20 pkt/block: 4x1 %.1f ms, 16x1 %.1f ms, 16x3 %.1f ms, 16x8 %.1f ms\n",
           a, b, c, d);
    CHECK(b <= 3.0);    /* 16 single notes fit in one block */
}

static void test_step_lengths(void) {
    /* Lengths are absolute, in 1/32 notes: step 0 = 4 (an 1/8 note: two 1/16
     * steps, tied over step 1), step 4 = 1 (a 1/32: half a 1/16 step). */
    reset(ENG_SRC_INTERNAL);
    const int32_t n = 60;
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, NULL, 0);
    eng_set_step(&eng, 0, 0, 100, 4, 0, 0, 100, 1, 0, &n, 1);
    eng_set_step(&eng, 0, 4, 100, 1, 0, 0, 100, 1, 0, &n, 1);
    eng_play(&eng, 1);
    run_blocks(SR / BLOCK);                      /* 1 s = 8 steps */
    long on[4], off[4]; int non = 0, noff = 0;
    for (int i = 0; i < nwire; i++) {
        uint8_t t = wire[i].p[1] & 0xF0;
        if (t == 0x90 && non < 4) on[non++] = wire[i].t;
        if (t == 0x80 && noff < 4) off[noff++] = wire[i].t;
    }
    CHECK(non == 2 && noff == 2);
    double step = SR * 60.0 / (120.0 * 4.0);
    CHECK(fabs((off[0] - on[0]) - 2 * step) <= BLOCK);
    CHECK(fabs((off[1] - on[1]) - step / 2) <= BLOCK);
    eng_set_step(&eng, 0, 0, 100, 999, 0, 0, 100, 1, 0, &n, 1);
    CHECK(eng.tracks[0].steps[0].len32 == ENG_LEN_MAX);
    /* absolute: the same length at 1/8 speed is still an 1/8 note (one step now) */
    reset(ENG_SRC_INTERNAL);
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, NULL, 0);
    eng_set_speed(&eng, 0, 12);
    eng_set_step(&eng, 0, 0, 100, 4, 0, 0, 100, 1, 0, &n, 1);
    eng_play(&eng, 1);
    run_blocks(SR / 2 / BLOCK);
    non = noff = 0;
    for (int i = 0; i < nwire; i++) {
        uint8_t t = wire[i].p[1] & 0xF0;
        if (t == 0x90 && non < 4) on[non++] = wire[i].t;
        if (t == 0x80 && noff < 4) off[noff++] = wire[i].t;
    }
    CHECK(non >= 1 && noff >= 1 && fabs((off[0] - on[0]) - 2 * step) <= BLOCK);
}

static void test_nudge(void) {
    /* One note per step on steps 0, 4, 8: step 4 nudged +12/24 (half a step
     * late), step 8 nudged -12/24 (half a step early). */
    reset(ENG_SRC_INTERNAL);
    const int32_t n = 60;
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, NULL, 0);
    eng_set_step(&eng, 0, 0, 100, 1, -12, 0, 100, 1, 0, &n, 1);   /* early on the very first step: on time */
    eng_set_step(&eng, 0, 4, 100, 1, 12, 0, 100, 1, 0, &n, 1);
    eng_set_step(&eng, 0, 8, 100, 1, -12, 0, 100, 1, 0, &n, 1);
    eng_play(&eng, 1);
    run_blocks(SR * 3 / 2 / BLOCK);              /* 1.5 s = 12 steps */
    long on[4]; int non = 0;
    for (int i = 0; i < nwire; i++) if ((wire[i].p[1] & 0xF0) == 0x90 && non < 4) on[non++] = wire[i].t;
    CHECK(non == 3);
    double step = SR * 60.0 / (120.0 * 4.0);
    CHECK(on[0] <= BLOCK);
    CHECK(fabs((on[1] - on[0]) - 4.5 * step) <= 2 * BLOCK);
    CHECK(fabs((on[2] - on[0]) - 7.5 * step) <= 2 * BLOCK);
    eng_set_step(&eng, 0, 1, 100, 1, -99, 0, 100, 1, 0, &n, 1);
    CHECK(eng.tracks[0].steps[1].nudge == -ENG_NUDGE_MAX);
    /* stop drops queued nudged notes: nothing starts after it */
    eng_set_step(&eng, 0, 9, 100, 1, 20, 0, 100, 1, 0, &n, 1);
    eng_play(&eng, 0);
    int before = nwire;
    run_blocks(200);
    for (int i = before; i < nwire; i++) CHECK((wire[i].p[1] & 0xF0) != 0x90);
    CHECK(eng.npending == 0);
}

static void test_conditions(void) {
    reset(ENG_SRC_INTERNAL);
    /* A:B order: 7 = 1:2, 8 = 2:2, 9 = 1:3 ... 41 = 8:8 */
    CHECK(eng_cond_eval(&eng, 0, 7, 100, 0) == 1 && eng_cond_eval(&eng, 0, 7, 100, 1) == 0 && eng_cond_eval(&eng, 0, 7, 100, 2) == 1);
    CHECK(eng_cond_eval(&eng, 0, 8, 100, 0) == 0 && eng_cond_eval(&eng, 0, 8, 100, 1) == 1);
    CHECK(eng_cond_eval(&eng, 0, 9, 100, 3) == 1 && eng_cond_eval(&eng, 0, 9, 100, 4) == 0);
    CHECK(eng_cond_eval(&eng, 0, 41, 100, 7) == 1 && eng_cond_eval(&eng, 0, 41, 100, 15) == 1 && eng_cond_eval(&eng, 0, 41, 100, 8) == 0);
    CHECK(eng_cond_eval(&eng, 0, ENG_COND_FIRST, 100, 0) == 1 && eng_cond_eval(&eng, 0, ENG_COND_FIRST, 100, 1) == 0);
    CHECK(eng_cond_eval(&eng, 0, ENG_COND_NFIRST, 100, 1) == 1);
    /* PRE follows the last conditional step; plain steps and PRE steps don't change it */
    eng_cond_eval(&eng, 2, 7, 100, 1);                    /* 1:2 on pass 1: false */
    CHECK(eng_cond_eval(&eng, 2, ENG_COND_PRE, 100, 0) == 0 && eng_cond_eval(&eng, 2, ENG_COND_NPRE, 100, 0) == 1);
    eng_cond_eval(&eng, 2, ENG_COND_ALWAYS, 100, 0);      /* plain step: PRE unchanged */
    CHECK(eng_cond_eval(&eng, 2, ENG_COND_PRE, 100, 0) == 0);
    eng_cond_eval(&eng, 2, 7, 100, 0);                    /* true */
    CHECK(eng_cond_eval(&eng, 2, ENG_COND_PRE, 100, 0) == 1);
    /* probability on its own: 50% over 4000 rolls, near half; 1%: rare; it also sets PRE */
    int hits = 0;
    for (int i = 0; i < 4000; i++) hits += eng_cond_eval(&eng, 1, ENG_COND_ALWAYS, 50, i);
    CHECK(hits > 1800 && hits < 2200);
    hits = 0;
    for (int i = 0; i < 4000; i++) hits += eng_cond_eval(&eng, 1, ENG_COND_ALWAYS, 1, i);
    CHECK(hits > 10 && hits < 90);
    /* condition AND probability: 1:2 with 100% plays every other pass; with 50% about a quarter */
    hits = 0;
    for (int i = 0; i < 4000; i++) hits += eng_cond_eval(&eng, 3, 7, 50, i);
    CHECK(hits > 800 && hits < 1200);
    /* end to end: 1:2 on a 4-step track plays on passes 0, 2, 4 only */
    const int32_t n = 60;
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, NULL, 0);
    eng_set_length(&eng, 0, 4);
    eng_set_step(&eng, 0, 0, 100, 1, 0, ENG_COND_AB, 100, 1, 0, &n, 1);
    nwire = 0;
    eng_play(&eng, 1);
    run_blocks(SR * 5 / 2 / BLOCK);              /* 2.5 s = 20 steps = 5 passes */
    CHECK(count_type(0x90) == 3);
}

static void test_ratchet_velocity(void) {
    CHECK(eng_ratchet_vel(100, 4, 0, 50) == 50 && eng_ratchet_vel(100, 4, 1, 50) == 67 && eng_ratchet_vel(100, 4, 3, 50) == 100);
    CHECK(eng_ratchet_vel(100, 4, 0, -50) == 100 && eng_ratchet_vel(100, 4, 3, -50) == 50);
    CHECK(eng_ratchet_vel(100, 4, 0, 100) == 1);   /* never 0 */
    CHECK(eng_ratchet_vel(90, 1, 0, 100) == 90 && eng_ratchet_vel(90, 4, 2, 0) == 90);
    /* end to end: 4 ratchets fading in from half: velocities rise to the step's */
    reset(ENG_SRC_INTERNAL);
    const int32_t n = 60;
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, NULL, 0);
    eng_set_step(&eng, 0, 0, 100, 2, 0, 0, 100, 4, 50, &n, 1);
    eng_play(&eng, 1);
    run_blocks(SR / 8 / BLOCK);
    int v[4], k = 0;
    for (int i = 0; i < nwire && k < 4; i++) if ((wire[i].p[1] & 0xF0) == 0x90) v[k++] = wire[i].p[3];
    CHECK(k == 4 && v[0] == 50 && v[1] == 67 && v[2] == 84 && v[3] == 100);
    eng_set_step(&eng, 0, 0, 100, 2, 0, 0, 100, 4, -999, &n, 1);
    CHECK(eng.tracks[0].steps[0].rvel == -100);
}

static void test_ratchets(void) {
    /* 4 ratchets on step 0: 4 hits a quarter step apart, each closed before the next. */
    reset(ENG_SRC_INTERNAL);
    const int32_t n = 60;
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, NULL, 0);
    eng_set_step(&eng, 0, 0, 100, 2, 0, 0, 100, 4, 0, &n, 1);
    eng_play(&eng, 1);
    run_blocks(SR / 4 / BLOCK);                  /* 2 steps */
    long on[8]; int non = 0, open = 0, ok = 1;
    for (int i = 0; i < nwire; i++) {
        uint8_t t = wire[i].p[1] & 0xF0;
        if (t == 0x90) { if (open) ok = 0; open = 1; if (non < 8) on[non++] = wire[i].t; }
        if (t == 0x80) open = 0;
    }
    CHECK(non == 4 && ok);
    double step = SR * 60.0 / (120.0 * 4.0);
    for (int h = 1; h < non; h++) CHECK(fabs((on[h] - on[h - 1]) - step / 4) <= BLOCK);
    eng_set_step(&eng, 0, 0, 100, 2, 0, 0, 100, 99, 0, &n, 1);
    CHECK(eng.tracks[0].steps[0].ratchet == ENG_RATCHET_MAX);
    /* a note 4 steps long with 8 ratchets: the hits spread over the whole note, half a step apart */
    reset(ENG_SRC_INTERNAL);
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, NULL, 0);
    eng_set_step(&eng, 0, 0, 100, 8, 0, 0, 100, 8, 0, &n, 1);
    eng_play(&eng, 1);
    run_blocks(SR / 2 / BLOCK + 4);              /* a little over 4 steps */
    non = 0; open = 0; ok = 1;
    long on8[8];
    for (int i = 0; i < nwire; i++) {
        uint8_t t = wire[i].p[1] & 0xF0;
        if (t == 0x90) { if (open) ok = 0; open = 1; if (non < 8) on8[non] = wire[i].t; non++; }
        if (t == 0x80) open = 0;
    }
    CHECK(non == 8 && ok);
    for (int h = 1; h < 8 && h < non; h++) CHECK(fabs((on8[h] - on8[h - 1]) - step / 2) <= BLOCK);
    /* worst case: 16 tracks x 8-note chords x 8 ratchets on one step: no pending overflow */
    reset(ENG_SRC_INTERNAL);
    int32_t chord[8];
    for (int k = 0; k < 8; k++) chord[k] = 40 + k * 3;
    for (int t = 0; t < 16; t++) eng_set_step(&eng, t, 0, 100, 1, 0, 0, 100, 8, 0, chord, 8);
    eng_play(&eng, 1);
    run_blocks(10);
    CHECK(eng.gate_overflows == 0);
}

static void test_loop_start(void) {
    /* Loop steps 4..7 (start 4, length 4): only notes 64..67 play, in order, wrapping. */
    reset(ENG_SRC_INTERNAL);
    for (int i = 0; i < 16; i++) { int32_t n = 60 + i; eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, &n, 1); }
    eng_set_loop(&eng, 0, 4, 4);
    eng_play(&eng, 1);
    run_blocks(SR / BLOCK);                      /* 8 steps = 2 passes */
    int seq[16], k = 0;
    for (int i = 0; i < nwire && k < 16; i++) if ((wire[i].p[1] & 0xF0) == 0x90) seq[k++] = wire[i].p[2];
    CHECK(k >= 8);
    for (int j = 0; j < 8 && j < k; j++) CHECK(seq[j] == 64 + j % 4);
    CHECK(eng_track_step(&eng, 0) >= 4 && eng_track_step(&eng, 0) <= 7);
    eng_set_loop(&eng, 0, 124, 16);              /* start + length clamps to 128 steps (8 pages) */
    CHECK(eng.tracks[0].start == 124 && eng.tracks[0].length == 4);
}

static void test_speeds(void) {
    /* Track 0 at 1/16 (6 pulses), track 1 at 1/8 (12), track 2 at 1/16T (4):
     * over one bar they fire 16, 8 and 24 times. Track 1's 1/2-length notes
     * (a 1/16 note, absolute) last half of its 1/8 step. */
    reset(ENG_SRC_INTERNAL);
    const int32_t a = 60, b = 50, c = 70;
    for (int i = 0; i < 16; i++) { eng_set_step(&eng, 1, i, 100, 2, 0, 0, 100, 1, 0, &b, 1); eng_set_step(&eng, 2, i, 100, 1, 0, 0, 100, 1, 0, &c, 1); }
    eng_set_speed(&eng, 1, 12);
    eng_set_speed(&eng, 2, 4);
    (void)a;
    eng_play(&eng, 1);
    run_blocks(SR * 2 / BLOCK - 2);              /* just under one bar at 120 BPM (2 s) */
    int n[3] = {0, 0, 0};
    long on1 = -1, off1 = -1;
    for (int i = 0; i < nwire; i++) {
        uint8_t st = wire[i].p[1];
        if ((st & 0xF0) == 0x90 && (st & 15) < 3) n[st & 15]++;
        if (st == 0x91 && on1 < 0) on1 = wire[i].t;
        if (st == 0x81 && off1 < 0) off1 = wire[i].t;
    }
    CHECK(n[0] == 16 && n[1] == 8 && n[2] == 24);
    double eighth = SR * 60.0 / (120.0 * 2.0);
    CHECK(fabs((off1 - on1) - eighth / 2) <= BLOCK);
    CHECK(eng.trig_mask == 0x7);
    eng_set_speed(&eng, 0, 1000);
    CHECK(eng.tracks[0].pps == 96);
}

static void test_strum(void) {
    /* A step's strum 20 ms: its notes start 0, 20, 40 ms apart, lowest first. */
    reset(ENG_SRC_INTERNAL);
    const int32_t chord[3] = { 60, 64, 67 };
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, NULL, 0);
    eng_set_step(&eng, 0, 0, 100, 2, 0, 0, 100, 1, 0, chord, 3);
    eng_set_step_strum(&eng, 0, 0, 20);
    eng_set_step_strum(&eng, 0, 1, 20);               /* an empty step: nothing to strum */
    eng_play(&eng, 1);
    run_blocks(40);
    long t[3]; int nn[3], k = 0;
    for (int i = 0; i < nwire && k < 3; i++) if ((wire[i].p[1] & 0xF0) == 0x90) { t[k] = wire[i].t; nn[k] = wire[i].p[2]; k++; }
    CHECK(k == 3);
    CHECK(nn[0] == 60 && nn[1] == 64 && nn[2] == 67);
    CHECK(labs((t[1] - t[0]) - SR / 50) <= BLOCK && labs((t[2] - t[0]) - 2 * SR / 50) <= BLOCK);
}

/* Mutate phrasing: a step's B / C notes play on the right passes of the loop. */
static void test_mut_phrasing(void) {
    const int32_t a = 60, b = 62, c = 64;
    const int modes[3][8] = { { 60, 60, 60, 60, 60, 60, 60, 60 }, { 60, 62, 60, 62, 60, 62, 60, 62 }, { 60, 62, 60, 64, 60, 62, 60, 64 } };
    for (int mode = 0; mode < 3; mode++) {
        reset(ENG_SRC_INTERNAL);
        eng_set_length(&eng, 0, 1);                       /* a one-step loop: each step is a pass */
        eng_set_step(&eng, 0, 0, 100, 1, 0, 0, 100, 1, 0, &a, 1);
        eng_set_step_variant(&eng, 0, 0, 0, &b, 1);
        eng_set_step_variant(&eng, 0, 0, 1, &c, 1);
        eng_set_mut_mode(&eng, mode);
        eng_play(&eng, 1);
        run_blocks(400);
        int nn[8], k = 0;
        for (int i = 0; i < nwire && k < 8; i++) if ((wire[i].p[1] & 0xF0) == 0x90) nn[k++] = wire[i].p[2];
        CHECK(k == 8);
        for (int i = 0; i < 8 && i < k; i++) CHECK(nn[i] == modes[mode][i]);
    }
    /* a new stp clears the variants */
    reset(ENG_SRC_INTERNAL);
    eng_set_step_variant(&eng, 0, 0, 0, &b, 1);
    eng_set_step(&eng, 0, 0, 100, 1, 0, 0, 100, 1, 0, &a, 1);
    CHECK(eng.tracks[0].steps[0].vcount[0] == 0);
    eng_set_mut_mode(&eng, 0);
}

/* POLY: ÷1 drives sequencer 1, ÷3 sequencer 2; each fire plays the step and moves on. */
static void test_poly(void) {
    reset(ENG_SRC_INTERNAL);
    const int32_t div[4] = { 1, 3, 1, 1 }, route[4] = { 1, 2, 0, 0 };
    const int32_t s1[4] = { 60, 62, 64, 65 }, s2[4] = { 48, 50, 52, 53 };
    eng_set_poly(&eng, 0, 1, 100, 1, ENG_PULSES_16TH, div, route);
    eng_set_poly_notes(&eng, 0, 0, s1);
    eng_set_poly_notes(&eng, 0, 1, s2);
    eng_play(&eng, 1);
    run_blocks(560);
    const int want[16] = { 60, 48, 62, 64, 65, 50, 60, 62, 64, 52, 65, 60, 62, 53, 64, 65 };
    int nn[16], k = 0;
    for (int i = 0; i < nwire && k < 16; i++) if ((wire[i].p[1] & 0xF0) == 0x90) nn[k++] = wire[i].p[2];
    CHECK(k == 16);
    for (int i = 0; i < k; i++) CHECK(nn[i] == want[i]);
}

static void test_swing(void) {
    /* Swing 66: every second 1/16 starts (2*0.66-1) = 0.32 of a step late; the
     * others stay on the grid. */
    reset(ENG_SRC_INTERNAL);
    eng_set_swing(&eng, 66);
    eng_play(&eng, 1);
    run_blocks(SR / 2 / BLOCK);                  /* 4 steps */
    long t[4]; int k = 0;
    for (int i = 0; i < nwire && k < 4; i++) if ((wire[i].p[1] & 0xF0) == 0x90) t[k++] = wire[i].t;
    CHECK(k == 4);
    double step = SR * 60.0 / (120.0 * 4.0);
    CHECK(fabs((t[1] - t[0]) - step * 1.32) <= BLOCK);
    CHECK(fabs((t[2] - t[0]) - step * 2) <= BLOCK);
    CHECK(fabs((t[3] - t[0]) - step * 3.32) <= BLOCK);
    eng_set_swing(&eng, 99);
    CHECK(eng.swing == 75);
    /* Gen swings the same way: every second tick of its line is late */
    reset(ENG_SRC_INTERNAL);
    const int32_t line[4] = { 60, 62, 64, 65 };
    eng_set_gen_notes(&eng, 0, 0, line, 4);
    eng_set_gen(&eng, 0, 1, 100, 1, 6, 4, 0);
    eng_set_swing(&eng, 66);
    eng_play(&eng, 1);
    run_blocks(SR / 2 / BLOCK);
    k = 0;
    for (int i = 0; i < nwire && k < 4; i++) if ((wire[i].p[1] & 0xF0) == 0x90) t[k++] = wire[i].t;
    CHECK(k == 4);
    CHECK(fabs((t[1] - t[0]) - step * 1.32) <= BLOCK);
    CHECK(fabs((t[2] - t[0]) - step * 2) <= BLOCK);
    CHECK(fabs((t[3] - t[0]) - step * 3.32) <= BLOCK);
}

static void test_lfo(void) {
    /* shapes at known phases */
    CHECK(fabsf(lfo_shape(LFO_SINE, 0.25, 0, 0) - 1.0f) < 1e-4f);
    CHECK(fabsf(lfo_shape(LFO_TRI, 0.5, 0, 0)) < 1e-4f && fabsf(lfo_shape(LFO_TRI, 0.75, 0, 0) + 1.0f) < 1e-4f);
    CHECK(fabsf(lfo_shape(LFO_RAMP_UP, 0.0, 0, 0) + 1.0f) < 1e-4f && fabsf(lfo_shape(LFO_RAMP_DOWN, 0.0, 0, 0) - 1.0f) < 1e-4f);
    CHECK(lfo_shape(LFO_SQUARE, 0.2, 0, 0) == 1.0f && lfo_shape(LFO_SQUARE, 0.7, 0, 0) == -1.0f);
    CHECK(lfo_shape(LFO_SH, 0.3, 0.1f, 0.6f) == 0.6f);
    CHECK(fabsf(lfo_shape(LFO_SMOOTH, 0.0, 0.1f, 0.6f) - 0.1f) < 1e-4f && fabsf(lfo_shape(LFO_SMOOTH, 1.0 - 1e-9, 0.1f, 0.6f) - 0.6f) < 1e-3f);
    /* S&H: a new value each cycle, in range */
    lfo_t l; lfo_init(&l, 3); l.on = 1; l.depth = 100; l.shape = LFO_SH;
    float v0 = lfo_now(&l); lfo_advance(&l, 1.0); float v1 = lfo_now(&l);
    CHECK(v0 != v1 && v1 >= -1.0f && v1 <= 1.0f);
    l.shape = LFO_SQUARE; l.phase = 0.7; CHECK(lfo_now(&l) == -1.0f);
    l.uni = 1; CHECK(lfo_now(&l) == 0.0f); l.phase = 0.2; CHECK(lfo_now(&l) == 1.0f);   /* unipolar: 0..1 */
    l.on = 0; CHECK(lfo_now(&l) == 0.0f);

    /* VELO: a square LFO, full depth, 1 bar a cycle: the first half bar loud, the second soft */
    reset(ENG_SRC_INTERNAL);
    eng_set_lfo(&eng, 0, 1, LFO_SQUARE, LFO_VELO, 100, 1, 96, LFO_RT_PLAY, 0, 74, -1, 64);
    eng_play(&eng, 1);
    run_blocks(SR * 2 / BLOCK);                           /* a bar at 120 = 2 s */
    int lo = 0, hi = 0;
    for (int i = 0; i < nwire; i++) if ((wire[i].p[1] & 0xF0) == 0x90) { if (wire[i].p[3] >= 127) hi++; else if (wire[i].p[3] <= 40) lo++; }
    CHECK(hi >= 6 && lo >= 6);

    /* TUNE: a square at full depth = two octaves of the scale (14 steps in C major) up then down: C4 -> C6 / C2 */
    reset(ENG_SRC_INTERNAL);
    eng_set_lfo(&eng, 0, 1, LFO_SQUARE, LFO_TUNE, 100, 1, 96, LFO_RT_PLAY, 0, 74, -1, 64);
    eng_play(&eng, 1);
    run_blocks(SR * 2 / BLOCK);
    int up = 0, down = 0, other = 0;
    for (int i = 0; i < nwire; i++) if ((wire[i].p[1] & 0xF0) == 0x90) { if (wire[i].p[2] == 84) up++; else if (wire[i].p[2] == 36) down++; else other++; }
    CHECK(up >= 6 && down >= 6 && other == 0);

    /* LEN: depth -100 square: the first half bar's notes 4x shorter than with the LFO off */
    reset(ENG_SRC_INTERNAL);
    eng_set_lfo(&eng, 0, 1, LFO_SQUARE, LFO_LEN, 100, 1, 96, LFO_RT_PLAY, 0, 74, -1, 64);
    for (int i = 0; i < 16; i++) { const int32_t n = 60; eng_set_step(&eng, 0, i, 100, 4, 0, 0, 100, 1, 0, &n, 1); }
    eng_play(&eng, 1);
    run_blocks(SR / 8 / BLOCK);                           /* the first step: on and still sounding (x4: 1/2 note) */
    long on_t = -1, off_t = -1;
    for (int i = 0; i < nwire; i++) { if (wire[i].p[1] == 0x90 && on_t < 0) on_t = wire[i].t; if (wire[i].p[1] == 0x80 && off_t < 0) off_t = wire[i].t; }
    CHECK(on_t >= 0 && off_t < 0);
    eng_set_lfo(&eng, 0, 0, LFO_SQUARE, LFO_LEN, 100, 1, 96, LFO_RT_PLAY, 0, 74, -1, 64);

    /* WOBBLE moves the timing, following the shape: a bar a cycle. Every step
     * plays once (16 a bar, none twice); unipolar +: never early, and late by
     * up to a step; unipolar -: never late; bipolar: both */
    const double step = SR * 60.0 / (120.0 * 4.0);
    const int cases[3][3] = { { 100, 1, LFO_SINE }, { -100, 1, LFO_SINE }, { 100, 0, LFO_TRI } };   /* depth, unipolar, shape */
    for (int c = 0; c < 3; c++) {
        reset(ENG_SRC_INTERNAL);
        eng_set_lfo(&eng, 0, 1, cases[c][2], LFO_WOBBLE, cases[c][0], 1, 96, LFO_RT_PLAY, cases[c][1], 74, -1, 64);
        eng_play(&eng, 1);
        run_blocks((int)(SR * 2.0 / BLOCK) - 8);          /* just under a bar: 16 steps */
        long ts[64]; int k = 0;
        for (int i = 0; i < nwire && k < 64; i++) if ((wire[i].p[1] & 0xF0) == 0x90) ts[k++] = wire[i].t;
        double lo = 0, hi = 0;
        for (int i = 0; i < k; i++) { const double off = (ts[i] - ts[0]) / step - i; if (off < lo) lo = off; if (off > hi) hi = off; }
        CHECK(k >= 15 && k <= (c == 1 ? 17 : 16));         /* early: the next bar's first may be in */
        if (c == 0) CHECK(lo > -0.05 && hi > 0.6 && hi < 1.05);
        if (c == 1) CHECK(hi < 0.05 && lo < -0.6 && lo > -1.05);
        if (c == 2) CHECK(lo < -0.3 && hi > 0.3);
    }
    /* DRIFT: slides away for good, depth 100 and a cycle a beat = a step a beat:
     * evenly spaced, every step once (+: 1/(1-1/4) steps apart; -: 1/(1+1/4)) */
    for (int sign = -1; sign <= 1; sign += 2) {
        reset(ENG_SRC_INTERNAL);
        eng_set_lfo(&eng, 0, 1, LFO_SQUARE, LFO_DRIFT, 100 * sign, 1, 24, LFO_RT_PLAY, 0, 74, -1, 64);
        eng_play(&eng, 1);
        run_blocks((int)(SR * 2.0 / BLOCK));
        long ts[64]; int k = 0;
        for (int i = 0; i < nwire && k < 64; i++) if ((wire[i].p[1] & 0xF0) == 0x90) ts[k++] = wire[i].t;
        CHECK(sign > 0 ? (k >= 12 && k <= 14) : (k >= 19 && k <= 21));
        const double want = step * (sign > 0 ? 1.0 / 0.75 : 1.0 / 1.25);
        for (int i = 2; i + 1 < k; i++) CHECK(fabs((double)(ts[i + 1] - ts[i]) - want) <= step * 0.15 + BLOCK);
    }
    /* CC: a triangle on CC 74 over a beat, bipolar 100%: values from 1 to 127
     * through 64, on channel 1, not more than one every 5 ms */
    reset(ENG_SRC_INTERNAL);
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, NULL, 0);
    eng_set_lfo(&eng, 0, 1, LFO_TRI, LFO_CC, 100, 1, 24, LFO_RT_PLAY, 0, 74, -1, 64);
    eng_play(&eng, 1);
    run_blocks((int)(SR * 0.5 / BLOCK));
    { int n = 0, lo = 200, hi = -1; long lastt = -100000, mingap = 1000000;
      for (int i = 0; i < nwire; i++) if (wire[i].p[1] == 0xB0 && wire[i].p[2] == 74) {
          n++; if (wire[i].p[3] < lo) lo = wire[i].p[3]; if (wire[i].p[3] > hi) hi = wire[i].p[3];
          if (wire[i].t - lastt < mingap) mingap = wire[i].t - lastt;
          lastt = wire[i].t; }
      CHECK(n > 20 && lo <= 3 && hi >= 125 && mingap >= SR / 200 - BLOCK); }
    /* unipolar from the knob's value: + only above 90, - only below it */
    for (int sg = -1; sg <= 1; sg += 2) {
        eng_set_lfo(&eng, 0, 1, LFO_TRI, LFO_CC, 100 * sg, 1, 24, LFO_RT_PLAY, 1, 74, -1, 90);
        nwire = 0;
        run_blocks((int)(SR * 0.5 / BLOCK));
        int lo = 200, hi = -1;
        for (int i = 0; i < nwire; i++) if (wire[i].p[1] == 0xB0 && wire[i].p[2] == 74) { if (wire[i].p[3] < lo) lo = wire[i].p[3]; if (wire[i].p[3] > hi) hi = wire[i].p[3]; }
        CHECK(sg > 0 ? (lo >= 89 && hi == 127) : (hi <= 91 && lo == 0));
    }
    /* ... on a fixed channel (a device's macro: channel 15) */
    eng_set_lfo(&eng, 0, 1, LFO_TRI, LFO_CC, 100, 1, 24, LFO_RT_PLAY, 0, 46, 14, 64);
    nwire = 0;
    run_blocks((int)(SR * 0.25 / BLOCK));
    { int n = 0; for (int i = 0; i < nwire; i++) if (wire[i].p[1] == 0xBE && wire[i].p[2] == 46) n++; CHECK(n > 5); }
    /* off: back in line, 16 a bar */
    reset(ENG_SRC_INTERNAL);
    eng_set_lfo(&eng, 0, 0, LFO_SINE, LFO_DRIFT, 100, 1, 96, LFO_RT_PLAY, 0, 74, -1, 64);
    eng_play(&eng, 1);
    run_blocks((int)(SR * 2.0 / BLOCK));
    CHECK(count_type(0x90) >= 16 && count_type(0x90) <= 17);
}

static void test_preview(void) {
    /* Stopped: preview plays the step once, notes close after its length. */
    reset(ENG_SRC_INTERNAL);
    const int32_t chord[2] = { 60, 64 };
    eng_set_step(&eng, 2, 5, 90, 2, 0, 0, 100, 1, 0, chord, 2);
    eng_preview(&eng, 2, 5);
    run_blocks(SR / 4 / BLOCK);                  /* two steps' time */
    CHECK(count_type(0x90) == 2 && count_type(0x80) == 2);
    CHECK(eng.playing == 0 && mo_open_count(&out) == 0);
    eng_preview(&eng, 2, 6);                     /* empty step: nothing */
    run_blocks(4);
    CHECK(count_type(0x90) == 2);
}

static void test_direction(void) {
    int seq[12];
    for (int p = 0; p < 12; p++) seq[p] = eng_dir_index(ENG_DIR_PING, p, 4);
    const int ping[12] = { 0, 1, 2, 3, 2, 1, 0, 1, 2, 3, 2, 1 };
    for (int p = 0; p < 12; p++) CHECK(seq[p] == ping[p]);
    const int pong[6] = { 3, 2, 1, 0, 1, 2 };
    for (int p = 0; p < 6; p++) CHECK(eng_dir_index(ENG_DIR_PONG, p, 4) == pong[p]);
    for (int p = 0; p < 8; p++) CHECK(eng_dir_index(ENG_DIR_REV, p, 4) == 3 - p % 4);
    CHECK(eng_dir_index(ENG_DIR_PING, 7, 1) == 0);
    /* end to end: a 4-step loop of notes 60..63 played in reverse */
    reset(ENG_SRC_INTERNAL);
    for (int i = 0; i < 16; i++) { int32_t n = 60 + i; eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, &n, 1); }
    eng_set_loop(&eng, 0, 0, 4);
    eng_set_dir(&eng, 0, ENG_DIR_REV);
    eng_play(&eng, 1);
    run_blocks(SR / 2 / BLOCK);                  /* 4 steps */
    int k = 0, got[4];
    for (int i = 0; i < nwire && k < 4; i++) if ((wire[i].p[1] & 0xF0) == 0x90) got[k++] = wire[i].p[2];
    CHECK(k == 4 && got[0] == 63 && got[1] == 62 && got[2] == 61 && got[3] == 60);
}

static void test_sounding(void) {
    reset(ENG_SRC_INTERNAL);
    const int32_t chord[2] = { 40, 100 };
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, NULL, 0);
    eng_set_step(&eng, 0, 0, 100, 8, 0, 0, 100, 1, 0, chord, 2);
    eng_play(&eng, 1);
    run_blocks(4);
    uint32_t m[4];
    eng_sounding(&eng, 0, m);
    CHECK(m[1] == (1u << (40 - 32)) && m[3] == (1u << (100 - 96)) && m[0] == 0 && m[2] == 0);
    eng_sounding(&eng, 1, m);
    CHECK(!m[0] && !m[1] && !m[2] && !m[3]);
}

static void test_arp_step_run(void) {
    /* An Arp track: a 1-beat step with C E G, arp Up at 1/16 (6 pulses):
     * 4 notes C E G C, a 1/16 apart; then nothing until the next step. */
    reset(ENG_SRC_INTERNAL);
    const int32_t ceg[3] = { 60, 64, 67 };
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, NULL, 0);
    eng_set_step(&eng, 0, 0, 90, 8, 0, 0, 100, 1, 0, ceg, 3);    /* length 8/32 = one beat */
    eng_set_arp(&eng, 0, 1, ARP_UP, 6, 1, 0, 1, 50);
    eng_play(&eng, 1);
    run_blocks(SR / 2 / BLOCK);                  /* 4 steps (one beat) and a bit */
    int notes[8], k = 0; long t[8];
    for (int i = 0; i < nwire && k < 8; i++) if ((wire[i].p[1] & 0xF0) == 0x90) { notes[k] = wire[i].p[2]; t[k] = wire[i].t; k++; }
    CHECK(k == 4);
    CHECK(notes[0] == 60 && notes[1] == 64 && notes[2] == 67 && notes[3] == 60);
    double six = SR * 60.0 / (120.0 * 4.0);
    CHECK(fabs((t[1] - t[0]) - six) <= BLOCK && fabs((t[3] - t[0]) - 3 * six) <= BLOCK);
    /* a slow rate (1 bar per step) with a fast arp: one step = 16 arp notes */
    reset(ENG_SRC_INTERNAL);
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, NULL, 0);
    eng_set_step(&eng, 0, 0, 90, 32, 0, 0, 100, 1, 0, ceg, 3);  /* a whole bar */
    eng_set_speed(&eng, 0, 96);
    eng_set_arp(&eng, 0, 1, ARP_UPDOWN, 6, 2, 0, 1, 50);
    eng_play(&eng, 1);
    run_blocks(SR * 2 / BLOCK - 4);
    CHECK(count_type(0x90) == 16);
}

static void test_arp_live(void) {
    /* Stopped: held pads arpeggiate on the free clock; release stops it; latch keeps it. */
    reset(ENG_SRC_INTERNAL);
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, NULL, 0);
    eng_set_arp(&eng, 2, 1, ARP_UP, 6, 1, 0, 1, 50);
    eng_arp_press(&eng, 2, 60, 100); eng_arp_press(&eng, 2, 67, 100);
    run_blocks(SR / 4 / BLOCK);                  /* a quarter second at 120 BPM = two 1/16 notes */
    int n1 = count_type(0x90);
    CHECK(n1 >= 2 && n1 <= 3);
    eng_arp_release(&eng, 2, 60); eng_arp_release(&eng, 2, 67);
    run_blocks(20);
    int n2 = count_type(0x90);
    run_blocks(SR / 4 / BLOCK);
    CHECK(count_type(0x90) == n2);               /* stopped after release */
    eng_set_latch(&eng, 2, 1);
    eng_arp_press(&eng, 2, 62, 100); eng_arp_release(&eng, 2, 62);
    run_blocks(SR / 4 / BLOCK);
    CHECK(count_type(0x90) > n2);                /* latched: keeps going after release */
    int n3 = count_type(0x90);
    eng_arp_press(&eng, 2, 65, 100); eng_arp_release(&eng, 2, 65);   /* a new chord replaces */
    run_blocks(SR / 4 / BLOCK);
    int last = -1;
    for (int i = 0; i < nwire; i++) if ((wire[i].p[1] & 0xF0) == 0x90) last = wire[i].p[2];
    CHECK(last == 65 && count_type(0x90) > n3);
    eng_set_latch(&eng, 2, 0);                   /* unlatched, nothing held: stops */
    int n4 = count_type(0x90);
    run_blocks(SR / 4 / BLOCK);
    CHECK(count_type(0x90) == n4);
    eng_set_arp(&eng, 2, 0, 0, 6, 1, 0, 1, 50);
    run_blocks(100);
    CHECK(mo_open_count(&out) == 0);
    /* Latched, then Play: it starts over from its first note on the downbeat. */
    reset(ENG_SRC_INTERNAL);
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, NULL, 0);
    eng_set_arp(&eng, 2, 1, ARP_UP, 6, 1, 0, 1, 50);
    eng_set_latch(&eng, 2, 1);
    eng_arp_press(&eng, 2, 60, 100); eng_arp_press(&eng, 2, 64, 100); eng_arp_press(&eng, 2, 67, 100);
    eng_arp_release(&eng, 2, 60); eng_arp_release(&eng, 2, 64); eng_arp_release(&eng, 2, 67);
    run_blocks(SR / 5 / BLOCK + 3);              /* part way through a round, off the grid */
    const int before = nwire;
    eng_play(&eng, 1);
    run_blocks(SR / 4 / BLOCK);
    int first = -1; long at = -1, second = -1;
    for (int i = before; i < nwire; i++) if ((wire[i].p[1] & 0xF0) == 0x90 && wire[i].p[3]) {
        if (first < 0) { first = wire[i].p[2]; at = wire[i].t; } else if (second < 0) { second = wire[i].t; break; }
    }
    CHECK(first == 60);                          /* from its first note */
    CHECK(second - at > 0 && labs((second - at) - (long)(SR * 60.0 / (120.0 * 4.0))) <= BLOCK);   /* then a 1/16 apart: on the grid */
    /* Latched, its steps are ignored (user 2026-12-18); latched with no notes, or unlatched, they play */
    for (int c = 0; c < 3; c++) {                /* 0 latched notes, 1 latch with none, 2 unlatched again */
        reset(ENG_SRC_INTERNAL);
        for (int i = 0; i < 16; i++) { const int32_t nt = 40; eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, NULL, 0); eng_set_step(&eng, 2, i, 100, 2, 0, 0, 100, 1, 0, &nt, 1); }
        eng_set_arp(&eng, 2, 1, ARP_UP, 6, 1, 0, 1, 50);
        eng_set_latch(&eng, 2, 1);
        if (c != 1) { eng_arp_press(&eng, 2, 60, 100); eng_arp_release(&eng, 2, 60); }
        if (c == 2) eng_set_latch(&eng, 2, 0);
        const int from = nwire;
        eng_play(&eng, 1);
        run_blocks(SR / 2 / BLOCK);
        int steps = 0, live = 0;
        for (int i = from; i < nwire; i++) if ((wire[i].p[1] & 0xF0) == 0x90 && wire[i].p[3]) { steps += wire[i].p[2] == 40; live += wire[i].p[2] == 60; }
        CHECK(c == 0 ? steps == 0 && live >= 3 : steps >= 3 && live == 0);
    }

}

static void test_count_in(void) {
    /* INTERNAL, 120 BPM, 1 bar of count-in: clicks at 0, .5, 1, 1.5 s (the
     * first accented), then the transport starts on the downbeat at 2 s and
     * step 1 plays then. The metronome's beat clicks go on after it. */
    reset(ENG_SRC_INTERNAL);
    eng_count_in(&eng, 1);
    long clicks[16]; int accent[16], countin[16], nc = 0;
    long first_note = -1;
    for (int b = 0; b < (int)(SR * 3 / BLOCK); b++) {
        eng_block(&eng, BLOCK, 120.0f);
        if (eng.click_due && nc < 16) { clicks[nc] = now_samples + eng.click_at; accent[nc] = eng.click_due == 2; countin[nc] = eng.click_countin; nc++; }
        eng.click_due = 0;
        sent_this_block = 0; mo_pump(&out);
        if (first_note < 0) for (int i = 0; i < nwire; i++) if ((wire[i].p[1] & 0xF0) == 0x90) { first_note = wire[i].t; break; }
        now_samples += BLOCK;
    }
    CHECK(nc >= 6);
    const double beat = SR * 0.5;
    for (int k = 0; k < 4; k++) {
        CHECK(fabs(clicks[k] - k * beat) <= 2);          /* sample-accurate */
        CHECK(countin[k] == 1);
        CHECK(accent[k] == (k == 0));
    }
    CHECK(countin[4] == 0 && accent[4] == 1);             /* the downbeat: the metronome's, a bar */
    CHECK(fabs(clicks[4] - 4 * beat) <= 2);
    CHECK(fabs(clicks[5] - 5 * beat) <= 2);
    CHECK(first_note >= 0 && fabs(first_note - 4 * beat) <= BLOCK);   /* step 1 on the downbeat */
    CHECK(eng.playing);
    /* cancelled count-in: nothing starts */
    reset(ENG_SRC_INTERNAL);
    eng_count_in(&eng, 1);
    run_blocks(SR / 2 / BLOCK);
    eng_count_in(&eng, 0);
    run_blocks(SR * 3 / BLOCK);
    CHECK(!eng.playing && count_type(0x90) == 0);
    /* FOLLOW: armed, nothing until Move starts; then the count-in runs on
     * Move's own clock pulses and its tempo is measured from them, even
     * when the host reports a stale 165 BPM. */
    reset(ENG_SRC_FOLLOW);
    eng_count_in(&eng, 1);
    for (int b = 0; b < 100; b++) { eng_block(&eng, BLOCK, 165.0f); CHECK(!eng.click_due); eng.click_due = 0; }
    CHECK(eng_counting(&eng) == 96);
    nwire = 0; now_samples = 0;
    eng_realtime(&eng, 0xFA);
    const double ppulse = SR * 60.0 / (120.0 * 24);          /* Move at 120: 918.75 samples a pulse */
    double next = 0; int fclicks = 0, fcountin = 0; long fnote = -1;
    for (int b = 0; b < (int)(SR * 3 / BLOCK); b++) {
        while (next < now_samples + BLOCK) { eng_realtime(&eng, 0xF8); next += ppulse; }
        if (eng.click_due) { fclicks++; if (eng.click_countin) fcountin++; eng.click_due = 0; }
        eng_block(&eng, BLOCK, 165.0f);
        if (eng.click_due) { fclicks++; if (eng.click_countin) fcountin++; eng.click_due = 0; }
        sent_this_block = 0; mo_pump(&out);
        if (fnote < 0) for (int i = 0; i < nwire; i++) if ((wire[i].p[1] & 0xF0) == 0x90) { fnote = wire[i].t; break; }
        now_samples += BLOCK;
    }
    CHECK(fcountin == 4);                                    /* 4 count-in clicks on Move's beats */
    CHECK(fclicks >= 6);                                     /* then the metronome's beats */
    CHECK(fnote >= 0 && fabs(fnote - 96 * ppulse) <= 2 * BLOCK);   /* step 1 one bar after Move started */
    CHECK(fabs(eng_effective_bpm(&eng) - 120.0f) < 1.0f);    /* measured, not the stale 165 */
    CHECK(eng_counting(&eng) == 0);
}

static void test_euclid_voices(void) {
    /* Voice A: E(3,8) at 1/16 on C4; voice B: E(1,4) at 1/8 on G4 (one hit a bar
     * of 4 eighths... = a hit every half note). OR: both play; A FIRST: where
     * both hit at once, only A. Steps don't play while Euclid is on. */
    reset(ENG_SRC_INTERNAL);                              /* track 0 has 60 on every step */
    eng_set_euc(&eng, 0, 1, EUC_OR);
    eng_set_euc_voice(&eng, 0, 0, 3, 8, 0, 100, 1, 6, (uint64_t)(0), (int32_t[]){ 72 }, 1);
    eng_set_euc_voice(&eng, 0, 1, 1, 4, 0, 90, 2, 12, (uint64_t)(0), (int32_t[]){ 79 }, 1);
    eng_play(&eng, 1);
    run_blocks(SR * 2 / BLOCK);                           /* 2 s = 1 bar at 120 */
    int a = 0, b = 0, other = 0;
    for (int i = 0; i < nwire; i++) {
        if ((wire[i].p[1] & 0xF0) != 0x90) continue;
        if (wire[i].p[2] == 72) a++; else if (wire[i].p[2] == 79) b++; else other++;
    }
    CHECK(other == 0);                                    /* the steps are silent */
    CHECK(a == 6);                                        /* E(3,8) twice in a bar of 16ths */
    CHECK(b == 2);                                        /* E(1,4) of eighths: twice a bar */
    /* A FIRST: B's hits fall on step 0 and 8 of A's cycle (pulses 0, 48), where A hits too */
    reset(ENG_SRC_INTERNAL);
    eng_set_euc(&eng, 0, 1, EUC_A_FIRST);
    eng_set_euc_voice(&eng, 0, 0, 3, 8, 0, 100, 1, 6, (uint64_t)(0), (int32_t[]){ 72 }, 1);
    eng_set_euc_voice(&eng, 0, 1, 1, 4, 0, 90, 2, 12, (uint64_t)(0), (int32_t[]){ 79 }, 1);
    eng_play(&eng, 1);
    run_blocks(SR * 2 / BLOCK);
    b = 0; a = 0;
    for (int i = 0; i < nwire; i++) if ((wire[i].p[1] & 0xF0) == 0x90) { if (wire[i].p[2] == 79) b++; else if (wire[i].p[2] == 72) a++; }
    CHECK(b == 0 && a == 6);
    /* a hit muted by hand doesn't play; Euclid off: the steps play again */
    reset(ENG_SRC_INTERNAL);
    eng_set_euc(&eng, 0, 1, EUC_OR);
    eng_set_euc_voice(&eng, 0, 0, 3, 8, 0, 100, 1, 6, (uint64_t)(1u << 3), (int32_t[]){ 72 }, 1);   /* E(3,8) = steps 0, 3, 6: mute 3 */
    eng_set_euc_voice(&eng, 0, 1, 0, 4, 0, 90, 2, 12, (uint64_t)(0), (int32_t[]){ 79 }, 1);
    eng_play(&eng, 1);
    run_blocks(SR * 2 / BLOCK);
    CHECK(count_type(0x90) == 4);
    eng_set_euc(&eng, 0, 0, 0);
    nwire = 0;
    run_blocks(SR / 2 / BLOCK);
    CHECK(count_type(0x90) >= 3);
    /* a chord voice: each hit plays all its notes */
    reset(ENG_SRC_INTERNAL);
    eng_set_euc(&eng, 0, 1, EUC_OR);
    eng_set_euc_voice(&eng, 0, 0, 2, 8, 0, 100, 1, 6, (uint64_t)(0), (int32_t[]){ 60, 64, 67 }, 3);
    eng_set_euc_voice(&eng, 0, 1, 0, 8, 0, 100, 1, 6, (uint64_t)(0), (int32_t[]){ 72 }, 1);
    eng_play(&eng, 1);
    run_blocks(SR / BLOCK);                               /* 8 sixteenths = one cycle: 2 hits */
    CHECK(count_type(0x90) == 6);
}

static void test_gen_line(void) {
    /* a 5-step line C . E G (muted) . at 1/16: per 5-step cycle 2 notes play; steps are silent */
    reset(ENG_SRC_INTERNAL);
    const int32_t line[5] = { 60, -1, 64, 67, -1 };
    eng_set_gen(&eng, 0, 1, 100, 1, 6, 5, 1u << 3);
    eng_set_gen_notes(&eng, 0, 0, line, 5);
    eng_play(&eng, 1);
    run_blocks((int)(SR * 1.25 / BLOCK));                 /* 10 sixteenths = 2 cycles */
    int c = 0, e = 0, other = 0;
    for (int i = 0; i < nwire; i++) {
        if ((wire[i].p[1] & 0xF0) != 0x90) continue;
        if (wire[i].p[2] == 60) c++; else if (wire[i].p[2] == 64) e++; else other++;
    }
    CHECK(c == 2 && e == 2 && other == 0);
    /* a 40-step line in pieces: one note at step 39 */
    reset(ENG_SRC_INTERNAL);
    const int32_t rest[16] = { -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1 };
    const int32_t last[8] = { -1, -1, -1, -1, -1, -1, -1, 72 };
    eng_set_gen_notes(&eng, 0, 0, rest, 16); eng_set_gen_notes(&eng, 0, 16, rest, 16); eng_set_gen_notes(&eng, 0, 32, last, 8);
    eng_set_gen(&eng, 0, 1, 100, 1, 6, 40, 0);
    eng_play(&eng, 1);
    run_blocks((int)(SR * 5.2 / BLOCK));                  /* 40 sixteenths = 5 s; just past */
    CHECK(count_type(0x90) == 1);
    eng_set_gen(&eng, 0, 0, 100, 1, 6, 5, 0);             /* off: the steps again */
    nwire = 0;
    run_blocks(SR / 2 / BLOCK);
    CHECK(count_type(0x90) >= 3);
}

static long first_note_at(int note, long after) {
    for (int i = 0; i < nwire; i++)
        if ((wire[i].p[1] & 0xF0) == 0x90 && wire[i].p[2] == note && wire[i].t >= after) return wire[i].t;
    return -1;
}

static void test_pattern_switch(void) {
    /* track 0: 16 steps of 60; track 1: a 5-step loop, 70 on its first step */
    reset(ENG_SRC_INTERNAL);
    const int32_t n70 = 70, n80 = 80, n90 = 90;
    eng_set_step(&eng, 1, 0, 100, 1, 0, 0, 100, 1, 0, &n70, 1);
    eng_set_loop(&eng, 1, 0, 5);
    /* the next patterns, in the bank: the playing ones untouched */
    eng_bank_edit(&eng, 1);
    eng_bank_clear(&eng, 0);
    eng_set_step(&eng, 0, 0, 100, 1, 0, 0, 100, 1, 0, &n80, 1);
    eng_set_loop(&eng, 0, 0, 4);
    eng_bank_clear(&eng, 1);
    eng_set_step(&eng, 1, 0, 100, 1, 0, 0, 100, 1, 0, &n90, 1);
    eng_bank_edit(&eng, 0);
    CHECK(eng.tracks[0].steps[1].count == 1 && eng.tracks[0].length == 16 && eng.tracks[1].length == 5);
    eng_set_mute(&eng, 1, 0);
    eng_play(&eng, 1);
    run_blocks(20);                                        /* a few pulses in */
    eng_pattern_switch(&eng, 7, 3, 0);                     /* at the end of the longest loop (16 steps = pulse 96) */
    CHECK(eng.sw_at == 96);
    run_blocks((int)(SR * 2.7 / BLOCK));
    const double spp = SR * 60.0 / (120.0 * 24);
    const long at = first_note_at(80, 0), at1 = first_note_at(90, 0);
    CHECK(at >= 0 && fabs(at - 96 * spp) < BLOCK + 2);
    CHECK(at1 >= 0 && labs(at1 - at) <= BLOCK);             /* both restart together */
    CHECK(first_note_at(60, at + BLOCK) < 0);              /* the old pattern is gone */
    CHECK(eng.sw_done_id == 7 && eng.sw_done_pulse == 96 && eng.sw_at < 0);
    CHECK(eng.tracks[0].origin == 96 && eng.tracks[0].length == 4 && eng.tracks[0].channel == 0);
    /* 80 again 4 steps later (its 4-step loop counts from the switch) */
    const long again = first_note_at(80, at + BLOCK);
    CHECK(again >= 0 && fabs(again - at - 24 * spp) < BLOCK + 2);
    CHECK(eng_track_step(&eng, 0) >= 0 && eng_track_step(&eng, 0) <= 3);

    /* 1 bar: the next bar line; editing the bank again cancels a waiting switch */
    eng_pattern_switch(&eng, 8, 1, 1);
    CHECK(eng.sw_at > eng.pulse && eng.sw_at % 96 == 0);
    eng_bank_edit(&eng, 1); eng_bank_edit(&eng, 0);
    CHECK(eng.sw_at < 0 && eng.sw_done_id == 7);
    /* next 1/16 keeps the place (origin unchanged) */
    eng_pattern_switch(&eng, 9, 1, 2);
    CHECK(eng.sw_at % 6 == 0);
    run_blocks(50);
    CHECK(eng.sw_done_id == 9 && eng.tracks[0].origin == 96 && eng.sw_done_pulse == -1);
    /* stopped: at once */
    eng_play(&eng, 0);
    eng_bank_edit(&eng, 1); eng_bank_clear(&eng, 0); eng_set_loop(&eng, 0, 0, 7); eng_bank_edit(&eng, 0);
    eng_pattern_switch(&eng, 10, 1, 0);
    CHECK(eng.sw_done_id == 10 && eng.tracks[0].length == 7);
    /* the track's mute stays with the track */
    eng_set_mute(&eng, 0, 1);
    eng_bank_edit(&eng, 1); eng_bank_clear(&eng, 0); eng_bank_edit(&eng, 0);
    eng_pattern_switch(&eng, 11, 1, 3);
    CHECK(eng.tracks[0].muted == 1);
}

static void test_performance_live(void) {
    /* Fill: FILL steps only while held, !FILL only while not */
    reset(ENG_SRC_INTERNAL);
    CHECK(eng_cond_eval(&eng, 0, ENG_COND_FILL, 100, 0) == 0 && eng_cond_eval(&eng, 0, ENG_COND_NFILL, 100, 0) == 1);
    eng_set_fill(&eng, 1);
    CHECK(eng_cond_eval(&eng, 0, ENG_COND_FILL, 100, 0) == 1 && eng_cond_eval(&eng, 0, ENG_COND_NFILL, 100, 0) == 0);
    eng_set_fill(&eng, 0);

    /* keyboard: +3 scale steps (C major: C -> F) on what the sequence plays, from the next note */
    reset(ENG_SRC_INTERNAL);
    const int32_t n60 = 60, n64 = 64;
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, &n60, 1);
    eng_set_ktrans(&eng, 0, 3);
    eng_play(&eng, 1);
    run_blocks(SR / 4 / BLOCK);
    int on65 = 0, on60 = 0, off65 = 0;
    for (int i = 0; i < nwire; i++) {
        if (wire[i].p[1] == 0x90 && wire[i].p[2] == 65) on65++;
        if (wire[i].p[1] == 0x90 && wire[i].p[2] == 60) on60++;
        if (wire[i].p[1] == 0x80 && wire[i].p[2] == 65) off65++;
    }
    CHECK(on65 >= 2 && on60 == 0 && off65 >= 1);
    eng_set_ktrans(&eng, 0, 0);

    /* beat repeat: a 1/4-note track (60 on step 1, 64 on step 2); a 1/32
     * repeat of the last notes, its own steps held back; it resumes after */
    reset(ENG_SRC_INTERNAL);
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, NULL, 0);
    eng_set_step(&eng, 0, 0, 90, 1, 0, 0, 100, 1, 0, &n60, 1);
    eng_set_step(&eng, 0, 1, 90, 1, 0, 0, 100, 1, 0, &n64, 1);
    eng_set_speed(&eng, 0, 24);
    eng_set_length(&eng, 0, 2);
    eng_set_repeat(&eng, 0, 3);                            /* stopped: nothing */
    CHECK(count_type(0x90) == 0);
    eng_set_repeat(&eng, 0, 0);
    eng_play(&eng, 1);
    run_blocks(10);                                        /* 60 has played */
    nwire = 0;
    eng_set_repeat(&eng, 0, 3);
    run_blocks(1);
    int first = -1;
    for (int i = 0; i < nwire && first < 0; i++) if (wire[i].p[1] == 0x90) first = wire[i].p[2];
    CHECK(first == 60);                                    /* at once */
    const double spp = SR * 60.0 / (120.0 * 24);
    run_blocks((int)(spp * 24 / BLOCK));                   /* past step 2's time: a beat of 1/32s */
    int r60 = 0, r64 = 0;
    for (int i = 0; i < nwire; i++) if (wire[i].p[1] == 0x90) { if (wire[i].p[2] == 60) r60++; if (wire[i].p[2] == 64) r64++; }
    CHECK(r60 >= 8 && r60 <= 10 && r64 == 0);              /* step 2 held back */
    eng_set_repeat(&eng, 0, 0);
    nwire = 0;
    run_blocks((int)(spp * 48 / BLOCK));                   /* two more beats: its own steps again */
    CHECK(count_type(0x90) >= 1);
    int ok = 1;
    for (int i = 0; i < nwire; i++) if (wire[i].p[1] == 0x90 && wire[i].p[2] != 60 && wire[i].p[2] != 64) ok = 0;
    CHECK(ok);
    CHECK(eng.ngates <= 1);
}

/* Drum mode: hand lanes on the track's steps, a Euclidean lane on its own
 * length, mutes, accents, lane probability and shift. */
static int drum_count(int note, int *vel_at4) {
    int c = 0;
    for (int i = 0; i < nwire; i++) if ((wire[i].p[1] & 0xF0) == 0x90 && wire[i].p[2] == note) {
        c++;
        if (vel_at4 && c == 2) *vel_at4 = wire[i].p[3];
    }
    return c;
}
static void test_drum(void) {
    reset(ENG_SRC_INTERNAL);
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, NULL, 0);   /* no Notes steps */
    eng_set_drum(&eng, 0, 1, 20);
    for (int i = 0; i < 16; i += 4) eng_set_drum_hit(&eng, 0, 0, i, 1, 100, 1, 0, 0, 100, 1, 0);   /* kick: four on the floor */
    eng_set_drum_hit(&eng, 0, 1, 4, 1, 90, 1, 0, 0, 100, 1, 0);                                   /* lane 1 on 2 and 4 */
    eng_set_drum_hit(&eng, 0, 1, 12, 1, 90, 1, 0, 0, 100, 1, 0);
    eng_set_drum_lane(&eng, 0, 0, 36, 100, 1, 100, 0, 0, 0, 0, 0, (uint64_t[]){ 1ull << 4, 0 });   /* kick accented on step 5 */
    eng_set_drum_lane(&eng, 0, 2, 42, 80, 1, 100, 0, 0, 3, 1, 0, NULL);           /* hat: E(1,3), a 3-step lane */
    eng_play(&eng, 1);
    const double step = SR * 60.0 / (120.0 * 4.0);
    run_blocks((int)(step * 16 / BLOCK) - 2);                                    /* one bar, not the next downbeat */
    int v4 = 0;
    CHECK(drum_count(36, &v4) == 4);
    CHECK(v4 == 120);                                                            /* 100 + accent 20 */
    CHECK(drum_count(37, NULL) == 2);                                            /* lane 1 = note 37 */
    CHECK(drum_count(42, NULL) == 6);                                            /* steps 0 3 6 9 12 15 */
    CHECK(drum_count(60, NULL) == 0);
    /* loud hits: no room above, so the unaccented ones drop; the gap stays the accent */
    reset(ENG_SRC_INTERNAL);
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, NULL, 0);
    eng_set_drum(&eng, 0, 1, 40);
    eng_set_drum_hit(&eng, 0, 0, 0, 1, 120, 1, 0, 0, 100, 1, 0);
    eng_set_drum_hit(&eng, 0, 0, 4, 1, 120, 1, 0, 0, 100, 1, 0);
    eng_set_drum_lane(&eng, 0, 0, 36, 100, 1, 100, 0, 0, 0, 0, 0, (uint64_t[]){ 1ull << 4, 0 });
    eng_play(&eng, 1);
    run_blocks((int)(step * 8 / BLOCK));
    int vs[2] = { 0, 0 }, na = 0;
    for (int i = 0; i < nwire && na < 2; i++) if ((wire[i].p[1] & 0xF0) == 0x90 && wire[i].p[2] == 36 && wire[i].p[3]) vs[na++] = wire[i].p[3];
    CHECK(na == 2 && vs[0] == 87 && vs[1] == 127);
    /* a muted lane plays nothing; lane probability 1% almost never */
    reset(ENG_SRC_INTERNAL);
    eng_set_drum(&eng, 0, 1, 0);
    for (int i = 0; i < 16; i++) eng_set_drum_hit(&eng, 0, 0, i, 1, 100, 1, 0, 0, 100, 1, 0);
    eng_set_drum_lane(&eng, 0, 0, 36, 100, 1, 100, 1, 0, 0, 0, 0, NULL);
    eng_play(&eng, 1);
    run_blocks((int)(step * 16 / BLOCK));
    CHECK(drum_count(36, NULL) == 0);
    CHECK(drum_count(60, NULL) == 0);                                            /* Drum plays instead of the steps */
    /* lane shift early: the hit on step 5 starts before its boundary */
    reset(ENG_SRC_INTERNAL);
    eng_set_drum(&eng, 0, 1, 0);
    eng_set_drum_hit(&eng, 0, 0, 4, 1, 100, 1, 0, 0, 100, 1, 0);
    eng_set_drum_lane(&eng, 0, 0, 36, 100, 1, 100, 0, -12, 0, 0, 0, NULL);
    eng_play(&eng, 1);
    run_blocks((int)(step * 6 / BLOCK));
    long at = -1;
    for (int i = 0; i < nwire; i++) if ((wire[i].p[1] & 0xF0) == 0x90 && wire[i].p[2] == 36) { at = wire[i].t; break; }
    CHECK(at >= 0 && fabs(at - step * 3.5) <= 2 * BLOCK);
    /* a Euclid hit's own velocity; moving the hits (new pattern) clears it */
    reset(ENG_SRC_INTERNAL);
    eng_set_drum(&eng, 0, 1, 0);
    eng_set_drum_lane(&eng, 0, 3, 39, 100, 1, 100, 0, 0, 4, 2, 0, NULL);   /* x.x. */
    const int32_t ev[4] = { 0, 0, 55, 0 };
    eng_set_drum_evel(&eng, 0, 3, 0, ev, 4);
    eng_play(&eng, 1);
    run_blocks((int)(step * 4 / BLOCK) - 2);
    int vv[4], nv = 0;
    for (int i = 0; i < nwire && nv < 4; i++) if ((wire[i].p[1] & 0xF0) == 0x90 && wire[i].p[2] == 39) vv[nv++] = wire[i].p[3];
    CHECK(nv == 2 && vv[0] == 100 && vv[1] == 55);
    eng_set_drum_lane(&eng, 0, 3, 39, 100, 1, 100, 0, 0, 4, 2, 1, NULL);   /* rotated: cleared */
    CHECK(eng.tracks[0].drum.lane[3].evel[2] == 0);
    reset(ENG_SRC_INTERNAL);
    eng_set_drum(&eng, 0, 1, 0);
    eng_set_drum_hit(&eng, 0, 0, 4, 1, 100, 1, 0, 0, 100, 1, 0);
    eng_set_drum_lane(&eng, 0, 0, 36, 100, 1, 100, 0, -12, 0, 0, 0, NULL);
    /* off: back to the steps; clear empties the lanes */
    eng_drum_clear(&eng, 0);
    CHECK(!eng.tracks[0].drum.lane[0].hits[4].on);
    eng_preview_drum(&eng, 0, 0, 4);                                             /* nothing there: nothing plays */
}

/* Euclid ACC: A plays; where B hits too, A is accented; B never sounds. */
static void test_euclid_acc(void) {
    reset(ENG_SRC_INTERNAL);
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, NULL, 0);
    const int32_t a = 36, b = 50;
    eng_set_euc(&eng, 0, 1, EUC_ACC);
    eng_set_accent(&eng, 0, 20);
    eng_set_euc_voice(&eng, 0, 0, 4, 16, 0, 100, 1, 6, 0, &a, 1);   /* A: steps 0 4 8 12 */
    eng_set_euc_voice(&eng, 0, 1, 2, 16, 0, 100, 1, 6, 0, &b, 1);   /* B: steps 0 8 */
    eng_play(&eng, 1);
    const double step = SR * 60.0 / (120.0 * 4.0);
    run_blocks((int)(step * 16 / BLOCK) - 2);
    int va[8], na = 0, nb = 0;
    for (int i = 0; i < nwire; i++) {
        if ((wire[i].p[1] & 0xF0) != 0x90) continue;
        if (wire[i].p[2] == 36 && na < 8) va[na++] = wire[i].p[3];
        if (wire[i].p[2] == 50) nb++;
    }
    CHECK(na == 4 && nb == 0);
    CHECK(na == 4 && va[0] == 120 && va[1] == 100 && va[2] == 120 && va[3] == 100);
}

/* HUM: velocity shaping by position, timing only from stage 6, Tight untouched, repeatable. */
static int hum_run(int hum, int role, int32_t *vel, long *at, int max) {
    reset(ENG_SRC_INTERNAL);
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, NULL, 0);
    eng_set_drum(&eng, 0, 1, 0);
    for (int i = 0; i < 16; i++) eng_set_drum_hit(&eng, 0, 6, i, 1, 100, 1, 0, 0, 100, 1, 0);   /* hat, every 16th */
    eng_set_drum_role(&eng, 0, 6, role);
    eng_set_hum(&eng, 0, hum);
    eng_play(&eng, 1);
    run_blocks((int)(SR * 60.0 / (120.0 * 4.0) * 16 / BLOCK) - 2);
    int n = 0;
    for (int i = 0; i < nwire && n < max; i++) if ((wire[i].p[1] & 0xF0) == 0x90 && wire[i].p[2] == 42) { vel[n] = wire[i].p[3]; at[n] = wire[i].t; n++; }
    return n;
}
/* A DRUM-type Notes track (one drum on every 16th): HUM by its ROLE; Tight = as written. */
static int type_hum_run(int hum, int role, int32_t *vel, long *at, int max) {
    reset(ENG_SRC_INTERNAL);
    const int32_t hat = 42;
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, &hat, 1);
    eng_set_track_role(&eng, 0, role);
    eng_set_hum(&eng, 0, hum);
    eng_play(&eng, 1);
    run_blocks((int)(SR * 60.0 / (120.0 * 4.0) * 16 / BLOCK) - 2);
    int n = 0;
    for (int i = 0; i < nwire && n < max; i++) if ((wire[i].p[1] & 0xF0) == 0x90 && wire[i].p[2] == 42 && wire[i].p[3]) { vel[n] = wire[i].p[3]; at[n] = wire[i].t; n++; }
    return n;
}
/* GROOVE: a hat on every 16th (a DRUM-type Notes track, or a kit lane), its
 * 2nd 16th 12/24 late and 40 softer; the 4th 6/24 early. */
static int groove_run(int role, int swing, int amount, int kit, int32_t *vel, long *at, int max, int mel) {
    reset(ENG_SRC_INTERNAL);
    const int32_t hat = 42;
    if (kit) {
        for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, NULL, 0);
        eng_set_drum(&eng, 0, 1, 0);
        for (int i = 0; i < 16; i++) eng_set_drum_hit(&eng, 0, 6, i, 1, 100, 1, 0, 0, 100, 1, 0);
        eng_set_drum_role(&eng, 0, 6, role);
    } else {
        for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, &hat, 1);
        eng_set_track_role(&eng, 0, role);
    }
    eng_set_swing(&eng, swing);
    int32_t nud[16] = { 0 }, vl[16] = { 0 };
    nud[1] = 12; vl[1] = -40; nud[3] = -6;
    eng_set_groove_nud(&eng, 0, nud, 16);
    eng_set_groove_vel(&eng, 0, vl, 16);
    eng_set_groove(&eng, amount >= 0, amount < 0 ? 0 : amount, 16, mel);
    eng_play(&eng, 1);
    run_blocks((int)(SR * 60.0 / (120.0 * 4.0) * 16 / BLOCK) - 2);
    int n = 0;
    for (int i = 0; i < nwire && n < max; i++) if ((wire[i].p[1] & 0xF0) == 0x90 && wire[i].p[2] == 42 && wire[i].p[3]) { vel[n] = wire[i].p[3]; at[n] = wire[i].t; n++; }
    return n;
}
static void test_groove(void) {
    const double step = SR * 60.0 / (120.0 * 4.0);
    int32_t v[32]; long at[32];
    for (int kit = 0; kit < 2; kit++) {
        int n = groove_run(ENG_HUM_HAT, 50, 100, kit, v, at, 32, 1);
        CHECK(n >= 15);
        CHECK(v[0] == 100 && v[1] == 60 && v[2] == 100);                  /* its accents */
        CHECK(fabs(at[1] - (step + step / 2)) <= BLOCK);                  /* 12/24 late */
        CHECK(fabs(at[3] - (3 * step - step / 4)) <= BLOCK);              /* 6/24 early */
        CHECK(fabs(at[2] - 2 * step) <= BLOCK);
        n = groove_run(ENG_HUM_ROLE_TIGHT, 50, 100, kit, v, at, 32, 1);     /* TIGHT: as written */
        for (int i = 0; i < n; i++) CHECK(v[i] == 100 && fabs(at[i] - step * i) <= BLOCK);
        n = groove_run(ENG_HUM_KICK, 50, 100, kit, v, at, 32, 1);           /* KICK: half */
        CHECK(v[1] == 80 && fabs(at[1] - (step + step / 4)) <= BLOCK);
        n = groove_run(ENG_HUM_HAT, 50, 50, kit, v, at, 32, 1);             /* amount 50: half */
        CHECK(v[1] == 80);
        n = groove_run(ENG_HUM_HAT, 75, 100, kit, v, at, 32, 1);            /* Swing 75 is ignored while it plays */
        CHECK(fabs(at[5] - 5 * step) <= BLOCK);
        n = groove_run(ENG_HUM_HAT, 75, -1, kit, v, at, 32, 1);             /* off: Swing again */
        CHECK(fabs(at[5] - (5 * step + step / 2)) <= BLOCK && v[1] == 100);
    }
    /* DRUMS only: a MEL track (role -1) plays as written; a DRUM-type one and a kit still groove */
    int n = groove_run(-1, 50, 100, 0, v, at, 32, 0);
    CHECK(n >= 15 && v[1] == 100 && fabs(at[1] - step) <= BLOCK);
    n = groove_run(-1, 50, 100, 0, v, at, 32, 1);                      /* DRUMS + MEL: grooved, fully */
    CHECK(v[1] == 60);
    n = groove_run(ENG_HUM_HAT, 50, 100, 0, v, at, 32, 0);
    CHECK(v[1] == 60);
    n = groove_run(ENG_HUM_HAT, 50, 100, 1, v, at, 32, 0);
    CHECK(v[1] == 60);
}

/* Swing / GROOVE on the tick modes (user 2026-12-05): Euclid, GEARS and Arp
 * at 1/16 swing and groove as the steps do. mode 0 Euclid, 1 GEARS, 2 Arp. */
static int tick_mode_run(int mode, int swing, int groove, long *at, int32_t *vel, int max) {
    reset(ENG_SRC_INTERNAL);
    const int32_t note = 60;
    if (mode == 0) {
        eng_set_euc_voice(&eng, 0, 0, 16, 16, 0, 100, 1, 6, 0, &note, 1);   /* a hit every 1/16 */
        eng_set_euc_voice(&eng, 0, 1, 0, 16, 0, 100, 1, 6, 0, &note, 0);
        eng_set_euc(&eng, 0, 1, EUC_OR);
    } else if (mode == 1) {
        const int32_t div[4] = { 1, 1, 1, 1 }, route[4] = { 1, 0, 0, 0 }, ns[4] = { 60, 60, 60, 60 };
        eng_set_poly(&eng, 0, 1, 100, 1, ENG_PULSES_16TH, div, route);
        eng_set_poly_notes(&eng, 0, 0, ns);
    } else {
        for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, NULL, 0);
        eng_set_step(&eng, 0, 0, 100, 32, 0, 0, 100, 1, 0, &note, 1);   /* a bar of one note */
        eng_set_arp(&eng, 0, 1, ARP_UP, 6, 1, 0, 1, 50);
    }
    eng_set_track_role(&eng, 0, -1);                        /* a MEL track, as the UI sends it */
    eng_set_swing(&eng, swing);
    int32_t nud[16] = { 0 }, vl[16] = { 0 };
    nud[1] = 12; vl[1] = -40; nud[3] = -6;                 /* 2nd 16th: half a 16th late, 40 softer; 4th early */
    eng_set_groove_nud(&eng, 0, nud, 16);
    eng_set_groove_vel(&eng, 0, vl, 16);
    eng_set_groove(&eng, groove, groove ? 100 : 0, 16, 1);
    eng_play(&eng, 1);
    run_blocks((int)(SR * 60.0 / (120.0 * 4.0) * 6 / BLOCK));
    int n = 0;
    for (int i = 0; i < nwire && n < max; i++) if ((wire[i].p[1] & 0xF0) == 0x90 && wire[i].p[3]) { at[n] = wire[i].t; vel[n] = wire[i].p[3]; n++; }
    return n;
}
static void test_tick_feel(void) {
    const double step = SR * 60.0 / (120.0 * 4.0);
    long at[16]; int32_t v[16];
    for (int mode = 0; mode < 3; mode++) {
        int n = tick_mode_run(mode, 66, 0, at, v, 16);          /* Swing 66 */
        CHECK(n >= 4);
        CHECK(fabs((at[1] - at[0]) - step * 1.32) <= BLOCK);
        CHECK(fabs((at[2] - at[0]) - step * 2) <= BLOCK);
        CHECK(fabs((at[3] - at[0]) - step * 3.32) <= BLOCK);
        n = tick_mode_run(mode, 75, 1, at, v, 16);              /* GROOVE (Swing ignored) */
        CHECK(n >= 4);
        CHECK(fabs((at[1] - at[0]) - step * 1.5) <= BLOCK);     /* late */
        CHECK(v[1] < v[0] && v[0] - v[1] >= 30);                /* softer */
        CHECK(fabs((at[2] - at[0]) - step * 2) <= BLOCK);
        CHECK(fabs((at[3] - at[0]) - step * 3) <= BLOCK);       /* early: on time (no look-ahead) */
        n = tick_mode_run(mode, 50, 0, at, v, 16);              /* straight */
        CHECK(fabs((at[1] - at[0]) - step) <= BLOCK);
    }
}

static void test_type_hum(void) {
    int32_t v[32]; long at[32];
    int n = type_hum_run(0, ENG_HUM_HAT, v, at, 32);
    CHECK(n >= 15);
    for (int i = 0; i < n; i++) CHECK(v[i] == 100);
    n = type_hum_run(10, ENG_HUM_HAT, v, at, 32);
    CHECK(n >= 15);
    int differ = 0;
    for (int i = 0; i < n; i++) if (v[i] != 100) differ++;
    CHECK(differ > 8);                                              /* the feel is in */
    n = type_hum_run(16, ENG_HUM_ROLE_TIGHT, v, at, 32);
    for (int i = 0; i < n; i++) CHECK(v[i] == 100);                 /* Tight: untouched */
}

static void test_hum(void) {
    int32_t v0[32], v1[32]; long t0[32], t1[32];
    const double step = SR * 60.0 / (120.0 * 4.0);
    int n = hum_run(0, ENG_HUM_HAT, v0, t0, 32);
    CHECK(n == 16);
    for (int i = 0; i < n; i++) CHECK(v0[i] == 100);
    n = hum_run(5, ENG_HUM_HAT, v1, t1, 32);                      /* velocity only */
    CHECK(n == 16);
    int sum_on = 0, sum_off = 0;
    for (int i = 0; i < n; i++) { if (i % 4 == 0) sum_on += v1[i]; else if (i & 1) sum_off += v1[i]; }
    CHECK(sum_on / 4 > sum_off / 8 + 5);                           /* beats louder than 16ths */
    for (int i = 0; i < n; i++) CHECK(fabs(t1[i] - step * i) <= BLOCK);   /* on the grid */
    n = hum_run(14, ENG_HUM_HAT, v1, t1, 32);                     /* + timing */
    CHECK(n == 16);
    int moved = 0;
    for (int i = 0; i < n; i++) if (fabs(t1[i] - step * i) > BLOCK) moved++;
    CHECK(moved > 0);
    int32_t v2[32]; long t2[32];
    CHECK(hum_run(14, ENG_HUM_HAT, v2, t2, 32) == 16);
    for (int i = 0; i < 16; i++) CHECK(v2[i] == v1[i] && t2[i] == t1[i]);   /* repeatable */
    /* stage 3 on a snare backbeat over 16 bars: the odd ghost / flam, never from an empty lane */
    reset(ENG_SRC_INTERNAL);
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, NULL, 0);
    eng_set_drum(&eng, 0, 1, 0);
    eng_set_drum_hit(&eng, 0, 2, 4, 1, 100, 1, 0, 0, 100, 1, 0);   /* lane 3 (snare role): 2 and 4 */
    eng_set_drum_hit(&eng, 0, 2, 12, 1, 100, 1, 0, 0, 100, 1, 0);
    eng_set_hum(&eng, 0, 16);
    eng_play(&eng, 1);
    run_blocks((int)(step * 16 * 16 / BLOCK) - 2);
    int sn = 0, other = 0;
    for (int i = 0; i < nwire; i++) if ((wire[i].p[1] & 0xF0) == 0x90) { if (wire[i].p[2] == 38) sn++; else other++; }
    CHECK(sn > 32 && sn < 64);                                     /* 32 backbeats + a few ghosts / flams */
    CHECK(other == 0);                                             /* the other snare-role lanes are empty: silent */
    n = hum_run(16, ENG_HUM_ROLE_TIGHT, v1, t1, 32);              /* Tight: untouched */
    CHECK(n == 16);
    for (int i = 0; i < n; i++) CHECK(v1[i] == 100 && fabs(t1[i] - step * i) <= BLOCK);
}

/* Drum rolls: a held roll pad plays its note on the grid every `rate` pulses,
 * each hit queued for recording; stopping it stops them. */
static void test_roll(void) {
    const double step = SR * 60.0 / (120.0 * 4.0);
    reset(ENG_SRC_INTERNAL);
    eng_play(&eng, 1);
    eng_set_roll(&eng, 0, 40, 90, 3);                              /* 1/32 */
    run_blocks((int)(step * 4 / BLOCK));                           /* a beat */
    int on = 0;
    for (int i = 0; i < nwire; i++) if ((wire[i].p[1] & 0xF0) == 0x90 && wire[i].p[2] == 40) { CHECK(wire[i].p[3] == 90); on++; }
    CHECK(on == 8);
    CHECK(eng.rhit_head == 8);
    CHECK(eng.rhit[1].pulse == 3 && eng.rhit[1].note == 40 && eng.rhit[1].vel == 90);
    eng_roll_vel(&eng, 0, 30);
    eng_set_roll(&eng, 0, 40, 30, 0);
    const int before = nwire;
    run_blocks((int)(step * 4 / BLOCK));
    int more = 0;
    for (int i = before; i < nwire; i++) if ((wire[i].p[1] & 0xF0) == 0x90 && wire[i].p[2] == 40) more++;
    CHECK(more == 0);
    /* stopped: it rolls too, from the press, at the tempo (and isn't queued to record) */
    reset(ENG_SRC_INTERNAL);
    eng_set_roll(&eng, 0, 41, 80, 6);                              /* 1/16 */
    run_blocks((int)(step * 4 / BLOCK) - 2);                       /* just under a beat */
    int st = 0;
    for (int i = 0; i < nwire; i++) if ((wire[i].p[1] & 0xF0) == 0x90 && wire[i].p[2] == 41 && wire[i].p[3] == 80) st++;
    CHECK(st == 4);
    CHECK(eng.rhit_head == 0);
    eng_set_roll(&eng, 0, 41, 80, 0);
}

/* Choke groups: a drum cuts the others in its group (note-off as it starts),
 * not drums outside it. */
static void test_choke(void) {
    const double step = SR * 60.0 / (120.0 * 4.0);
    reset(ENG_SRC_INTERNAL);
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, NULL, 0);
    eng_set_drum(&eng, 0, 1, 0);
    eng_set_drum_hit(&eng, 0, 6, 0, 1, 100, 32, 0, 0, 100, 1, 0);   /* lane 7 (open hat, 42): step 1, held a whole bar */
    eng_set_drum_hit(&eng, 0, 8, 4, 1, 100, 1, 0, 0, 100, 1, 0);    /* lane 9 (44): step 5 */
    eng_set_drum_hit(&eng, 0, 0, 2, 1, 100, 1, 0, 0, 100, 1, 0);    /* the kick (36): step 3, no group */
    eng_set_drum_choke(&eng, 0, 6, 1);
    eng_set_drum_choke(&eng, 0, 8, 1);
    eng_play(&eng, 1);
    run_blocks((int)(step * 4.5 / BLOCK));                        /* past step 5 */
    int off42 = -1, on44 = -1, off42_kick = 0;
    for (int i = 0; i < nwire; i++) {
        const uint8_t st = wire[i].p[1] & 0xF0, n = wire[i].p[2];
        const int off = st == 0x80 || (st == 0x90 && wire[i].p[3] == 0);
        if (st == 0x90 && wire[i].p[3] && n == 36 && off42 < 0) off42_kick = 1;
        if (off && n == 42 && off42 < 0) off42 = i;
        if (st == 0x90 && wire[i].p[3] && n == 44) on44 = i;
    }
    CHECK(off42_kick);                                            /* the kick (no group) didn't cut it */
    CHECK(off42 >= 0 && on44 >= 0 && off42 < on44);              /* the closed hat cut the open one, just before it */
}

/* FOLLOW: a follower's notes move by the chord source's root (scale steps,
 * the nearer way), a rest keeps the last chord, + its own interval. */
static void test_follow(void) {
    const double step = SR * 60.0 / (120.0 * 4.0);
    reset(ENG_SRC_INTERNAL);                                      /* (C major: the engine's default) */
    const int32_t c = 60, f = 65, g = 67, n60 = 60;
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, NULL, 0);
    eng_set_step(&eng, 0, 0, 100, 1, 0, 0, 100, 1, 0, &c, 1);   /* the chords: I on 1, IV on 5, V on 9, then rests */
    eng_set_step(&eng, 0, 4, 100, 1, 0, 0, 100, 1, 0, &f, 1);
    eng_set_step(&eng, 0, 8, 100, 1, 0, 0, 100, 1, 0, &g, 1);
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 1, i, 90, 1, 0, 0, 100, 1, 0, &n60, 1);
    eng_set_chord_src(&eng, 0);
    eng_set_chord_deg(&eng, 0, 0); eng_set_chord_deg(&eng, 4, 3); eng_set_chord_deg(&eng, 8, -3);   /* IV above home, V below it */
    for (int i = 0; i < 16; i++) if (i != 0 && i != 4 && i != 8) eng_set_chord_deg(&eng, i, ENG_CHORD_REST);
    eng_set_follow(&eng, 1, 1, 0, 0);
    eng_play(&eng, 1);
    run_blocks((int)(step * 16 / BLOCK) - 2);
    int got[16], k = 0;
    for (int i = 0; i < nwire && k < 16; i++) if (wire[i].p[1] == 0x91 && wire[i].p[3]) got[k++] = wire[i].p[2];
    CHECK(k == 16);
    for (int i = 0; i < 16 && i < k; i++) {
        const int want = i < 4 ? 60 : i < 8 ? 65 : 55;            /* I, IV up (+3), V below home (-3: G3), the rests keep V */
        if (got[i] != want) { fprintf(stderr, "step %d: %d, want %d\n", i, got[i], want); CHECK(0); }
    }
    reset(ENG_SRC_INTERNAL);                                      /* + a 3rd above (HARM +2); not following: as written */
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, NULL, 0);
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 1, i, 90, 1, 0, 0, 100, 1, 0, &n60, 1);
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 2, i, 90, 1, 0, 0, 100, 1, 0, &n60, 1);
    eng_set_chord_src(&eng, 0);
    eng_set_follow(&eng, 1, 1, 2, 0);
    eng_play(&eng, 1);
    run_blocks((int)(step * 2 / BLOCK));
    int h = -1, plain = -1;
    for (int i = 0; i < nwire; i++) { if (wire[i].p[1] == 0x91 && h < 0) h = wire[i].p[2]; if (wire[i].p[1] == 0x92 && plain < 0) plain = wire[i].p[2]; }
    CHECK(h == 64 && plain == 60);
    /* VOICE: each note to the nearest note of the chord. Under F (IV): C stays, E -> F, G -> A */
    reset(ENG_SRC_INTERNAL);
    const int32_t fch = 65, notes3[3] = { 60, 64, 67 };
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, &fch, 1);
    eng_set_step(&eng, 1, 0, 90, 1, 0, 0, 100, 1, 0, notes3, 3);
    for (int i = 1; i < 16; i++) eng_set_step(&eng, 1, i, 90, 1, 0, 0, 100, 1, 0, NULL, 0);
    eng_set_chord_src(&eng, 0);
    for (int i = 0; i < 16; i++) eng_set_chord_deg(&eng, i, 3);
    eng_set_follow(&eng, 1, 1, 0, 1);
    eng_play(&eng, 1);
    run_blocks((int)(step / BLOCK));
    int v[3], nv = 0;
    for (int i = 0; i < nwire && nv < 3; i++) if (wire[i].p[1] == 0x91 && wire[i].p[3]) v[nv++] = wire[i].p[2];
    CHECK(nv == 3);
    int has60 = 0, has65 = 0, has69 = 0;
    for (int i = 0; i < nv; i++) { has60 |= v[i] == 60; has65 |= v[i] == 65; has69 |= v[i] == 69; }
    CHECK(has60 && has65 && has69);
    /* RNGE: an octave's zone round C4: a follower climbing 2 octaves folds back in; PHRS RISE: low to high across the loop */
    reset(ENG_SRC_INTERNAL);
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, NULL, 0);
    for (int i = 0; i < 16; i++) { const int32_t nn = 48 + 2 * i; eng_set_step(&eng, 1, i, 90, 1, 0, 0, 100, 1, 0, &nn, 1); }
    eng_set_chord_src(&eng, 0);
    eng_set_follow(&eng, 1, 1, 0, 0);
    eng_set_follow_shape(&eng, 1, 12, 60, ENG_PHR_OFF);
    eng_play(&eng, 1);
    run_blocks((int)(step * 16 / BLOCK) - 2);
    int lo = 127, hi = 0, cnt = 0;
    for (int i = 0; i < nwire; i++) if (wire[i].p[1] == 0x91 && wire[i].p[3]) { cnt++; if (wire[i].p[2] < lo) lo = wire[i].p[2]; if (wire[i].p[2] > hi) hi = wire[i].p[2]; }
    CHECK(cnt == 16 && lo >= 54 && hi <= 66);
    reset(ENG_SRC_INTERNAL);
    const int32_t c4 = 60;
    for (int i = 0; i < 16; i++) { eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, NULL, 0); eng_set_step(&eng, 1, i, 90, 1, 0, 0, 100, 1, 0, &c4, 1); }
    eng_set_chord_src(&eng, 0);
    eng_set_follow(&eng, 1, 1, 0, 0);
    eng_set_follow_shape(&eng, 1, 0, 60, ENG_PHR_RISE);
    eng_play(&eng, 1);
    run_blocks((int)(step * 16 / BLOCK) - 2);
    int first = -1, last = -1;
    for (int i = 0; i < nwire; i++) if (wire[i].p[1] == 0x91 && wire[i].p[3]) { if (first < 0) first = wire[i].p[2]; last = wire[i].p[2]; }
    CHECK(first < 60 && last > 60);
    /* Gen following F (IV), SHIFT: the whole line moves with the chord, as Notes do (D -> G, 3 scale steps up) */
    for (int mode = 0; mode < 2; mode++) {
    reset(ENG_SRC_INTERNAL);
    const int32_t fsrc = 65, dline[8] = { 62, 62, 62, 62, 62, 62, 62, 62 };
    for (int i = 0; i < 16; i++) { eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, &fsrc, 1); eng_set_step(&eng, 1, i, 90, 1, 0, 0, 100, 1, 0, NULL, 0); }
    eng_set_gen(&eng, 1, 1, 90, 1, ENG_PULSES_16TH, 8, 0);
    eng_set_gen_notes(&eng, 1, 0, dline, 8);
    eng_set_chord_src(&eng, 0);
    for (int i = 0; i < 16; i++) eng_set_chord_deg(&eng, i, 3);
    eng_set_follow(&eng, 1, 1, 0, mode);
    eng_play(&eng, 1);
    run_blocks((int)(step * 8 / BLOCK) - 2);
    int gn[8], ng = 0;
    for (int i = 0; i < nwire && ng < 8; i++) if (wire[i].p[1] == 0x91 && wire[i].p[3]) gn[ng++] = wire[i].p[2];
    CHECK(ng == 8);
    if (mode == 0) for (int i = 0; i < ng; i++) CHECK(gn[i] == 67);
    /* VOICE: its strong steps on F / A / C, the others as generated (here D, a passing note) */
    else for (int i = 0; i < ng; i++) CHECK(i % 2 ? gn[i] == 62 : (gn[i] == 60 || gn[i] == 65));
    }
}

/* Session TRNS: every MEL track moves by scale steps; a DRUM-type track never does. */
static void test_gtrans(void) {
    const double step = SR * 60.0 / (120.0 * 4.0);
    reset(ENG_SRC_INTERNAL);                                      /* (C major) */
    const int32_t c = 60;
    for (int i = 0; i < 16; i++) { eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, &c, 1); eng_set_step(&eng, 1, i, 100, 1, 0, 0, 100, 1, 0, &c, 1); }
    eng_set_track_role(&eng, 1, 0);                               /* track 2: a DRUM type (KICK) */
    eng_set_gtrans(&eng, 2);                                      /* +2 scale steps: C -> E */
    eng_play(&eng, 1);
    run_blocks((int)(step / BLOCK));
    int mel = -1, drum = -1;
    for (int i = 0; i < nwire; i++) {
        if (wire[i].p[1] == 0x90 && wire[i].p[3] && mel < 0) mel = wire[i].p[2];
        if (wire[i].p[1] == 0x91 && wire[i].p[3] && drum < 0) drum = wire[i].p[2];
    }
    CHECK(mel == 64 && drum == 60);
    reset(ENG_SRC_INTERNAL);                                      /* NoPerf: the track keeps its notes */
    for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, &c, 1);
    eng_set_noperf(&eng, 0, 1);
    eng_set_gtrans(&eng, 2);
    eng_play(&eng, 1);
    run_blocks((int)(step / BLOCK));
    int kept = -1;
    for (int i = 0; i < nwire; i++) if (wire[i].p[1] == 0x90 && wire[i].p[3] && kept < 0) kept = wire[i].p[2];
    CHECK(kept == 60);
    eng_set_noperf(&eng, 0, 0);
    eng_set_gtrans(&eng, 0);
}

/* Motion: a CC knob's value goes out on its step and glides to the next
 * step's; a step without one sends the knob's own; a lane the hand holds waits;
 * the notes are untouched. */
static void test_motion(void) {
    reset(ENG_SRC_INTERNAL);
    const int32_t c = 60;
    for (int i = 0; i < 4; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, &c, 1);
    eng_set_loop(&eng, 0, 0, 4);
    const int32_t cc[2] = { 0, 100 };
    eng_set_motion(&eng, 0, ENG_MOT_CC0 + 3, 0, cc, 2);
    CHECK(eng.tracks[0].mot_on == (1u << 3));
    eng_set_motion_cc(&eng, 0, 3, 21, -1, -1);
    eng_play(&eng, 1);
    run_blocks((int)(SR * 1.1 / BLOCK));          /* a little over 8 steps at 120 BPM */
    int notes[16], nn = 0, ccs[400], nc = 0;
    for (int i = 0; i < nwire; i++) {
        if (wire[i].p[1] == 0x90 && nn < 16) notes[nn++] = wire[i].p[2];
        if (wire[i].p[1] == 0xB0 && wire[i].p[2] == 21 && nc < 400) ccs[nc++] = wire[i].p[3];
    }
    CHECK(nn >= 8);
    for (int k = 0; k < 8; k++) CHECK(notes[k] == 60);   /* motion leaves the notes alone */
    CHECK(nc > 10 && ccs[0] == 0);
    int mono = 1, hit100 = 0;
    for (int k = 1; k < nc; k++) { if (ccs[k] < ccs[k - 1] && ccs[k] != 0) mono = 0; if (ccs[k] == 100) hit100 = 1; }
    CHECK(hit100 && mono);                         /* 0 glides up to 100 over step 1 (then 0 again on the next pass) */
    eng_play(&eng, 0);
    /* a CC's own value where nothing is recorded */
    eng_clear_motion(&eng, 0, -1);
    eng_set_motion(&eng, 0, ENG_MOT_CC0 + 3, 0, cc, 1);
    eng_set_motion_cc(&eng, 0, 3, 21, -1, 50);
    nwire = 0;
    eng_play(&eng, 1);
    run_blocks((int)(SR * 0.6 / BLOCK));
    nc = 0;
    for (int i = 0; i < nwire; i++) if (wire[i].p[1] == 0xB0 && wire[i].p[2] == 21 && nc < 400) ccs[nc++] = wire[i].p[3];
    CHECK(nc >= 2 && ccs[0] == 0 && ccs[1] == 50);  /* step 1 recorded, step 2: the knob's own */
    eng_play(&eng, 0);
    /* the hand holds the CC lane: none of its motion goes out */
    eng_motion_hold(&eng, 0, 1 << 3);
    nwire = 0;
    eng_play(&eng, 1);
    run_blocks((int)(SR * 0.6 / BLOCK));
    int held = 0;
    for (int i = 0; i < nwire; i++) if (wire[i].p[1] == 0xB0 && wire[i].p[2] == 21) held++;
    CHECK(held == 0);
    eng_play(&eng, 0);
    eng_clear_motion(&eng, 0, -1);
    CHECK(eng.tracks[0].mot_on == 0 && eng.tracks[0].mot[3][0] == ENG_MOT_NONE);
}

/* Pass capture: the last whole pass as it went out (transposed, the
 * probability rolls as they fell), at its places without the swing; a nudge
 * kept; CC knob values logged by step. */
static void test_pass_capture(void) {
    reset(ENG_SRC_INTERNAL);
    const int32_t c = 60, d = 62;
    eng_set_step(&eng, 0, 0, 100, 2, 0, 0, 100, 1, 0, &c, 1);
    eng_set_step(&eng, 0, 1, 90, 2, 0, 0, 50, 1, 0, &d, 1);     /* 50%: whatever fell */
    eng_set_step(&eng, 0, 2, 100, 1, 0, 0, 100, 1, 0, &c, 0);   /* (reset fills every step: empty) */
    eng_set_step(&eng, 0, 3, 80, 2, 6, 0, 100, 1, 0, &c, 1);    /* nudged a quarter step late */
    eng_set_loop(&eng, 0, 0, 4);
    eng_set_swing(&eng, 66);
    eng_set_ktrans(&eng, 0, 1);                                  /* the keyboard: up a scale step */
    eng_play(&eng, 1);
    run_blocks((int)(SR * 0.5 * 2.6 / BLOCK));                   /* 4 steps = 0.5 s: past 2 passes */
    eng_pass_cc(&eng, 0, 74, -1, 33);
    eng_pass_snap(&eng, 0);
    CHECK(eng.snap.ok && eng.snap.track == 0);
    CHECK(eng.snap.plen == 4 * 6 * ENG_PASS_U);
    const eng_pass_t *p = &eng.snap.p;
    int saw0 = 0, saw3 = 0;
    for (int i = 0; i < p->n; i++) {
        const eng_pass_note_t *n = &p->note[i];
        if (n->u == 0) { saw0 = 1; CHECK(n->note == 62 && n->vel == 100); }         /* C + a scale step = D */
        else if (abs(n->u - (3 * 6 * ENG_PASS_U + 6 * 6 * ENG_PASS_U / 24)) <= 1) { saw3 = 1; CHECK(n->note == 62); }   /* step 4, its nudge, no swing */
        else CHECK(abs(n->u - 1 * 6 * ENG_PASS_U) <= 1 && n->note == 64);     /* step 2 (if it fell): on the step, not swung */
        CHECK(n->len > 0 && n->len <= 2 * 3 * ENG_PASS_U + 1);                /* a 1/16 (two 32nds) */
    }
    CHECK(saw0 && saw3);
    eng_play(&eng, 0);
    eng_pass_snap(&eng, 0);                                      /* stopped: the last pass heard is still there */
    CHECK(eng.snap.ok);
    {   /* a CC knob turned: logged on its step */
        eng_play(&eng, 1); run_blocks((int)(SR * 0.6 / BLOCK));
        eng_pass_cc(&eng, 0, 74, -1, 33); eng_pass_cc(&eng, 0, 74, -1, 40);   /* the same step: the last value */
        run_blocks((int)(SR * 1.0 / BLOCK));
        eng_pass_snap(&eng, 0);
        int found = 0;
        for (int i = 0; i < eng.snap.p.ncc; i++) if (eng.snap.p.cc[i].num == 74) { found++; CHECK(eng.snap.p.cc[i].val == 40); }
        CHECK(found <= 1);
        eng_play(&eng, 0);
    }
    eng_set_swing(&eng, 50);
    eng_set_ktrans(&eng, 0, 0);
    /* not a whole pass yet: armed, taken when the next one ends */
    reset(ENG_SRC_INTERNAL);
    eng_set_step(&eng, 0, 0, 100, 2, 0, 0, 100, 1, 0, &c, 1);
    eng_set_loop(&eng, 0, 0, 4);
    eng_play(&eng, 1);
    run_blocks((int)(SR * 0.2 / BLOCK));
    const int id = eng.snap.id;
    eng_pass_snap(&eng, 0);
    CHECK(eng.snap.id == id && eng.pass_arm == 0);
    run_blocks((int)(SR * 0.5 / BLOCK));
    CHECK(eng.snap.id == id + 1 && eng.snap.ok && eng.snap.p.n == 4);   /* (reset's C on every step) */
    eng_play(&eng, 0);
}

/* A MOONO track (monophonic): a note still held ends right after the next one starts (a tie never
 * slides back to it); a USB track keeps its overlaps. */
typedef struct { long t; uint8_t st, d1; } syn_log_t;
static syn_log_t slog[256];
static int nslog = 0;
static void syn_capture(void *ctx, int lane, int at, uint8_t st, uint8_t d1, uint8_t d2) {
    (void)ctx; (void)d2;
    if (lane == 0 && nslog < 256) slog[nslog++] = (syn_log_t){ now_samples + at, (uint8_t)(st & 0xF0), d1 };
}
static void test_mono_tie(void) {
    for (int mono = 0; mono < 2; mono++) {
        reset(ENG_SRC_INTERNAL);
        nslog = 0;
        if (mono) { mo_set_synth(&out, syn_capture, NULL, &eng.cur_offset); mo_set_route(&out, 0, MO_ROUTE_SYNTH); }
        const int32_t n36 = 36, n60 = 60;
        for (int i = 0; i < 16; i++) eng_set_step(&eng, 0, i, 100, 1, 0, 0, 100, 1, 0, &n60, 0);
        eng_set_step(&eng, 0, 0, 100, 8, 0, 0, 100, 1, 0, &n36, 1);    /* step 1: 4 steps long */
        eng_set_step(&eng, 0, 3, 100, 2, 0, 0, 100, 1, 0, &n60, 1);    /* step 4: one step */
        nwire = 0;
        eng_play(&eng, 1);
        run_blocks(300);                                               /* (a 1/16 at 120 = 43 blocks: past step 6) */
        eng_play(&eng, 0); run_blocks(2);
        if (mono) {
            long on60 = -1, off36 = -1;
            for (int i = 0; i < nslog; i++) {
                if (slog[i].st == 0x90 && slog[i].d1 == 60 && on60 < 0) on60 = slog[i].t;
                if (slog[i].st == 0x80 && slog[i].d1 == 36 && off36 < 0) { off36 = slog[i].t; CHECK(on60 >= 0); }   /* after 60 started */
            }
            CHECK(on60 > 0 && off36 == on60);                          /* at the same sample, just after it */
        } else {
            long on60 = -1, off36 = -1;
            for (int i = 0; i < nwire; i++) {
                const uint8_t st = wire[i].p[1] & 0xF0, d1 = wire[i].p[2];
                if ((st == 0x90 && wire[i].p[3]) && d1 == 60 && on60 < 0) on60 = wire[i].t;
                if ((st == 0x80 || (st == 0x90 && !wire[i].p[3])) && d1 == 36 && off36 < 0) off36 = wire[i].t;
            }
            CHECK(on60 > 0 && off36 > on60);                           /* USB: the overlap stays */
        }
    }
}

int main(void) {
    test_mono_tie();
    test_pass_capture();
    test_motion();
    test_gtrans();
    test_follow();
    test_choke();
    test_roll();
    test_stop_sweep();
    test_performance_live();
    test_pattern_switch();
    test_gen_line();
    test_euclid_voices();
    test_count_in();
    test_arp_step_run();
    test_arp_live();
    test_sounding();
    test_ratchet_velocity();
    test_direction();
    test_preview();
    test_swing();
    test_tick_feel();
    test_lfo();
    test_strum();
    test_mut_phrasing();
    test_poly();
    test_drum();
    test_euclid_acc();
    test_hum();
    test_speeds();
    test_loop_start();
    test_conditions();
    test_ratchets();
    test_nudge();
    test_step_lengths();
    test_bandwidth();
    test_sixteen_tracks_chords();
    test_mute();
    test_step_edit();
    test_internal_timing();
    test_stop_releases();
    test_inf_drone();
    test_euc_play();
    test_euc_spice();
    test_type_hum();
    test_groove();
    test_clock_out_internal();
    test_follow_move();
    test_follow_join();
    test_retrigger_not_cut();
    test_source_switch_stops();
    if (failures) { fprintf(stderr, "%d failure(s)\n", failures); return 1; }
    printf("engine tests: all passed\n");
    return 0;
}
