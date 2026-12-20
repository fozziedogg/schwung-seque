/*
 * seque DSP: the timing and MIDI-output half of the module.
 *
 * Every entry point here runs on Move's SPI audio thread (FIFO 70, ~2.9 ms
 * blocks). Rules: no malloc/free after create_instance, no file I/O, no
 * logging, no locks. All state is preallocated in seque_t.
 *
 * What it does:
 *   - applies UI command batches (protocol.h), one command per edit
 *   - runs the sequencer (engine.h) on Move's clock or its own
 *   - plays the pads live (pads.h), so notes don't wait for the UI tick
 *   - sends MIDI to USB and/or Move's instruments (midi_out.h)
 *   - reports a status line the UI reads ~40 times a second
 */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>

#include "plugin_api_v1.h"
#include "protocol.h"
#include "midi_out.h"
#include "engine.h"
#include "pads.h"
#include "recev.h"
#include "synth.h"
#include "web.h"

#define SEQUE_DSP_VERSION 95
#define REC_RING 16
#define CAP_MAX 512       /* notes the Capture buffer remembers */
#define CAPQ_MAX 512
#define PAD_FIRST 68
#define PAD_COUNT 32

typedef struct {
    const host_api_v1_t *host;
    midi_out_t out;
    engine_t eng;
    synth_t syn;             /* seque: the built-in Moono voices (tracks routed to MOONO) */
    int32_t join_pending;    /* FOLLOW: try once to join a transport already running */

    uint32_t ack;            /* last applied command batch */
    int32_t  pong;           /* echo of the last "ping" */
    uint32_t blocks;         /* render_block calls since load */

    pads_t   pads;           /* live pads: notes or chords, strum */
    int16_t  arp_pad[PAD_COUNT];    /* Arp tracks: the note each held pad gave the arp, -1 = none */
    /* Drum mode's right 4x4: velocity pads play at a fixed velocity; roll
     * pads roll their note at a rate while held (playing). */
    uint8_t  pad_vel[PAD_COUNT];    /* 0 = as played */
    uint8_t  pad_roll[PAD_COUNT];   /* pulses, 0 = not a roll pad */
    uint32_t roll_held;             /* roll pads down (bits) */
    int     roll_fixed;             /* a velocity pad set this roll's level: pressure leaves it */
    int32_t  roll_pad, roll_ch;     /* the pad rolling now and its track, -1 = none */
    uint32_t roll_group;            /* recording: a roll's hits share one id (stacked as ratchets) */
    uint32_t rhit_read;             /* engine roll hits handled */
    /* Chords' HOLD: a chord pad let go keeps sounding until the next chord
     * pad is pressed (or HOLD goes off); its recorded length runs to then. */
    uint8_t  pad_hold;
    uint32_t hold_latched;          /* pads let go but still sounding (bits) */

    /* diagnostics */
    uint32_t pads_seen;      /* pad notes delivered to on_midi */
    uint32_t at_seen, at_block;   /* pad pressure delivered here: how many, the block of the last */
    int32_t  shift_held;     /* Move's Shift, as it arrives (Arp: Shift + pad edits the arp, silently) */
    uint32_t pad_on, pad_off; /* pad presses / releases delivered */
    int32_t  last_pad;       /* the pad pressed last (with pon: the UI follows presses it doesn't get, e.g. Move's editor has the pads) */
    uint32_t ext_seen;       /* 3-byte external messages */
    uint32_t clock_seen;     /* 0xF8 pulses */
    uint32_t rt_last;        /* last realtime byte (FA/FB/FC...) */
    uint32_t bad_batches;
    uint32_t unknown_cmds;   /* commands not applied: unknown name or wrong argument count */
    int32_t  full_vel;       /* Full Velocity (Move, Shift + Step 10): pads play at 127 */

    /* The click (metronome, count-in): a short decaying sine into Move's audio. */
    int32_t  metro;          /* metronome on (transport beats click) */
    int32_t  click_level;    /* 0..100 */
    int32_t  click_pos;      /* samples into the sounding click, -1 = none */
    int32_t  click_accent;
    double   click_phase;
    uint32_t clicks;         /* clicks sounded, for the status line */

    /* Recording: pads played while recording (and the transport runs) become
     * events the UI writes as steps. A note is timed on press, measured on
     * release; notes pressed within a 1/32 share a step (a chord). */
    int32_t  rec;
    struct { int32_t on, track, step, nudge, vel, n, chord, group; double p0; int8_t notes[8]; } rec_held[PAD_COUNT];
    uint32_t group_ctr;      /* chord ids: notes played together share one (b bits 16-23) */
    uint32_t rec_last_group;
    double   rec_last_p; int32_t rec_last_track, rec_last_step, rec_last_nudge;
    double   rec_now;        /* the last transport position seen, for a release after Stop */
    uint32_t eng_playing_since;   /* counts transport starts: chords never span two */
    uint32_t rec_last_since;
    int32_t  was_playing;
    uint32_t rec_count;      /* events made so far; the ring keeps the last REC_RING */
    uint32_t rec_a[REC_RING], rec_b[REC_RING];
    uint32_t rec_acked;      /* events the UI has read (rack); Capture's queue waits for room */

    /* Capture (Move): every pad note on the selected track, recording or
     * not, so what was just played can be made into steps afterwards. */
    struct cap_note {
        int8_t track, note, vel, pad;
        uint32_t run;        /* transport run (changes on every start / stop) */
        int32_t playing;     /* played while the transport ran */
        double p0;           /* transport position (playing) */
        double c0, c1;       /* the never-stopping clock: start, end (c1 < 0 = still held) */
    } cap[CAP_MAX];
    uint32_t cap_n;          /* notes so far; the buffer keeps the last CAP_MAX */
    uint32_t run_id;
    uint32_t capq_a[CAPQ_MAX], capq_b[CAPQ_MAX];
    uint32_t capq_head, capq_tail;
    uint32_t cap_seq, cap_last;   /* captures done; notes in the last one */
    uint32_t cap_group;
    web_t web;               /* the browser page's mailbox (web.h); zeroed by calloc */
} seque_t;

static const host_api_v1_t *g_host = NULL;

/* Moono's host: the Move's, but the tempo and the beat are seque's (its own when it runs the
 * clock, Move's when it follows), so a MOONO track's Delay and LFO Sync follow what plays.
 * (Plain function pointers, no context: the one seque instance.) */
static seque_t *g_seq = NULL;
static host_api_v1_t g_moono_host;
static float moono_bpm(void) { return g_seq ? eng_effective_bpm(&g_seq->eng) : 120.0f; }
static double moono_beat(void) {
    if (!g_seq) return -1.0;
    const double p = eng_now_pulses(&g_seq->eng);
    return p < 0.0 ? -1.0 : p / ENG_PPQN;                /* stopped, or counting in: no beat */
}

static void capture(seque_t *s);

/* A 64-step mask sent as four 16-bit pieces, low first. */
static uint64_t mask64(const int32_t *a) {
    return (uint64_t)(a[0] & 0xFFFF) | ((uint64_t)(a[1] & 0xFFFF) << 16)
         | ((uint64_t)(a[2] & 0xFFFF) << 32) | ((uint64_t)(a[3] & 0xFFFF) << 48);
}


/* ---- Chords' HOLD: let the held chords go (recording ends them now) ---- */
static void rec_release(seque_t *s, int pad);
static void cap_release(seque_t *s, int pad);
static void hold_release(seque_t *s) {
    for (int k = 0; k < PAD_COUNT; k++) if (s->hold_latched & (1u << k)) {
        rec_release(s, k); cap_release(s, k); pads_release(&s->pads, k);
    }
    s->hold_latched = 0;
}

/* ---- drum rolls (Drum mode's roll pads) ---- */
static void roll_stop(seque_t *s) {
    if (s->roll_ch >= 0) eng_set_roll(&s->eng, s->roll_ch, 0, 1, 0);
    s->roll_pad = -1; s->roll_ch = -1; s->roll_held = 0;
}

/* The rolling pad's pressure is its hits' velocity (user 2026-12-19), from the strike's on; a finger
 * lifting (0) changes nothing, so a roll's last hits don't drop away */
#define ROLL_VEL_MIN 10
static void roll_press(seque_t *s, int pad, int pressure) {
    if (s->roll_ch < 0 || pad != s->roll_pad || s->roll_fixed || s->full_vel || pressure <= 0) return;
    eng_roll_vel(&s->eng, s->roll_ch, pressure < ROLL_VEL_MIN ? ROLL_VEL_MIN : pressure);
}

static void apply_command(void *ctx, const char *op, const int32_t *a, int n) {
    seque_t *s = (seque_t *)ctx;
    if (strcmp(op, "ping") == 0 && n == 1) {
        s->pong = a[0];
    } else if (strcmp(op, "non") == 0 && n == 3) {
        mo_note_on(&s->out, a[0], a[1], a[2]);
    } else if (strcmp(op, "cc") == 0 && n == 3) {
        /* cc <channel> <number> <value>: in order with the notes (for Performance mode) */
        if (a[0] >= 0 && a[0] <= 15 && a[1] >= 0 && a[1] <= 127 && a[2] >= 0 && a[2] <= 127) {
            mo_cc(&s->out, a[0], a[1], a[2]);
            eng_pass_cc(&s->eng, a[0], a[1], -1, a[2]);   /* (pass capture) */
        }
    } else if (strcmp(op, "ccc") == 0 && n == 4) {
        /* ccc <track> <wire channel> <number> <value>: a CC on a fixed channel, routed like the track */
        if (a[0] >= 0 && a[0] <= 15 && a[1] >= 0 && a[1] <= 15 && a[2] >= 0 && a[2] <= 127 && a[3] >= 0 && a[3] <= 127) {
            mo_cc_on(&s->out, a[0], a[1], a[2], a[3]);
            eng_pass_cc(&s->eng, a[0], a[2], a[1], a[3]);
        }
    } else if (strcmp(op, "noff") == 0 && n == 2) {
        mo_note_off(&s->out, a[0], a[1]);
    } else if (strcmp(op, "panic") == 0 && n == 0) {
        hold_release(s);
        pads_release_all(&s->pads);
        for (int t = 0; t < ENG_TRACKS; t++) {
            eng_arp_t *ar = &s->eng.tracks[t].arp;
            ar->live.active = 0; ar->live.n = 0; ar->held = 0; ar->latch = 0;
        }
        for (int i = 0; i < PAD_COUNT; i++) s->arp_pad[i] = -1;
        roll_stop(s);
        eng_count_in(&s->eng, 0);
        for (int t = 0; t < ENG_TRACKS; t++) { eng_set_repeat(&s->eng, t, 0); eng_set_ktrans(&s->eng, t, 0); }
        eng_set_fill(&s->eng, 0);
        eng_release_all(&s->eng);
        mo_panic(&s->out);
    } else if (strcmp(op, "stp") == 0 && n >= 11) {
        /* stp <track> <step> <vel> <len32> <nudge> <cond> <prob> <ratchet> <rvel> <aptn> <arng> [note...] */
        eng_set_step(&s->eng, a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7], a[8], a + 11, n - 11);
        eng_set_step_arp(&s->eng, a[0], a[1], a[9], a[10]);
    } else if (strcmp(op, "arp") == 0 && n == 8) {
        /* arp <track> <on> <pattern> <pulses per note> <octaves> <distance> <cycles> <gate %> */
        eng_set_arp(&s->eng, a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7]);
    } else if (strcmp(op, "rec") == 0 && n == 1) {
        /* rec <on>: pads played while the transport runs are recorded */
        s->rec = a[0] ? 1 : 0;
        s->rec_last_p = ENG_STOPPED;                      /* a new take: no chord with the last one */
    } else if (strcmp(op, "rack") == 0 && n == 1) {
        /* rack <n>: the UI has read recorded events up to n */
        if ((uint32_t)a[0] > s->rec_acked) s->rec_acked = (uint32_t)a[0];
    } else if (strcmp(op, "cap") == 0 && n == 0) {
        capture(s);
    } else if (strcmp(op, "met") == 0 && n == 2) {
        /* met <on> <level 0..100>: the metronome */
        s->metro = a[0] ? 1 : 0;
        s->click_level = a[1] < 0 ? 0 : (a[1] > 100 ? 100 : a[1]);
    } else if (strcmp(op, "cin") == 0 && n == 1) {
        /* cin <bars>: count in (clicks), then INTERNAL starts on the downbeat; 0 = cancel */
        eng_count_in(&s->eng, a[0]);
    } else if (strcmp(op, "fvel") == 0 && n == 1) {
        s->full_vel = a[0] ? 1 : 0;
    } else if (strcmp(op, "euc") == 0 && n == 3) {
        /* euc <track> <on> <boolean> */
        eng_set_euc(&s->eng, a[0], a[1], a[2]);
    } else if (strcmp(op, "espc") == 0 && n == 4) {
        /* espc <track> <amount 0..100> <seed> <focus 0..100>: Euclid SPICE */
        eng_set_euc_spice(&s->eng, a[0], a[1], a[2], a[3]);
    } else if (strcmp(op, "eplay") == 0 && (n == 3 || n == 4)) {
        /* eplay <track> <voice> <play> [<octaves>]: Euclid PLAY (0 PULSE, else arp pattern + 1), its octave range */
        eng_set_euc_play(&s->eng, a[0], a[1], a[2], n == 4 ? a[3] : 1);
    } else if (strcmp(op, "ev") == 0 && n >= 12) {
        /* ev <track> <voice> <hits> <steps> <rot> <vel> <len32> <pps> <mute: 4 x 16 bits, low first> [note...] */
        eng_set_euc_voice(&s->eng, a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7], mask64(a + 8), a + 12, n - 12);
    } else if (strcmp(op, "gen") == 0 && n == 10) {
        /* gen <track> <on> <vel> <len32> <pps> <steps> <mute: 4 x 16 bits, low first> */
        eng_set_gen(&s->eng, a[0], a[1], a[2], a[3], a[4], a[5], mask64(a + 6));
    } else if (strcmp(op, "poly") == 0 && n == 13) {
        /* poly <track> <on> <vel> <len32> <pps> <div x4> <route x4 (1 S1, 2 S2, 3 both)> */
        eng_set_poly(&s->eng, a[0], a[1], a[2], a[3], a[4], a + 5, a + 9);
    } else if (strcmp(op, "mpr") == 0 && n == 2) {
        /* mpr <track> <pressure 0..127>: a pad's pressure as the UI got it, for a MOONO track,
         * when it doesn't come here itself (none for ~0.1 s) */
        if ((s->at_seen == 0 || s->blocks - s->at_block > 40) && synth_voice_of(&s->syn, a[0] & 15) >= 0)
            synth_event(&s->syn, a[0] & 15, 0, (uint8_t)(0xD0 | (a[0] & 15)), (uint8_t)(a[1] < 0 ? 0 : a[1] > 127 ? 127 : a[1]), 0);
    } else if (strcmp(op, "rlp") == 0 && n == 2) {
        /* rlp <pad> <pressure>: a roll pad's, as mpr: only when it doesn't come here itself */
        if (s->at_seen == 0 || s->blocks - s->at_block > 40) roll_press(s, a[0], a[1]);
    } else if (strcmp(op, "pn") == 0 && n == 6) {
        /* pn <track> <seq 0|1> <note x4 (-1 = muted)> */
        eng_set_poly_notes(&s->eng, a[0], a[1], a + 2);
    } else if (strcmp(op, "psv") == 0 && n == 6) {
        /* psv <track> <seq 0|1> <velocity x4 (0 = the track's)> */
        eng_set_poly_vels(&s->eng, a[0], a[1], a + 2);
    } else if (strcmp(op, "drum") == 0 && n == 3) {
        /* drum <track> <on> <accent amount> */
        eng_set_drum(&s->eng, a[0], a[1], a[2]);
    } else if (strcmp(op, "acc") == 0 && n == 2) {
        /* acc <track> <amount>: velocity added to accented hits (Euclid ACC) */
        eng_set_accent(&s->eng, a[0], a[1]);
    } else if (strcmp(op, "trole") == 0 && n == 2) {
        /* trole <track> <role>: a DRUM-type track's HUM role */
        eng_set_track_role(&s->eng, a[0], a[1]);
    } else if (strcmp(op, "hum") == 0 && n == 2) {
        /* hum <track> <0..16>: Drum HUM */
        eng_set_hum(&s->eng, a[0], a[1]);
    } else if (strcmp(op, "dln") == 0 && n == 12 + ENG_MAX_STEPS / 16) {
        /* dln <track> <lane> <note> <vel> <len32> <prob> <mute> <shift> <euclid steps (0 = hand)> <hits> <rot> <accents: 8 x 16 bits> <HUM role> */
        uint64_t acc[ENG_MAX_STEPS / 64];
        for (int w = 0; w < ENG_MAX_STEPS / 64; w++) acc[w] = mask64(a + 11 + 4 * w);
        eng_set_drum_lane(&s->eng, a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7], a[8], a[9], a[10], acc);
        eng_set_drum_role(&s->eng, a[0], a[1], a[11 + ENG_MAX_STEPS / 16]);
    } else if (strcmp(op, "fol") == 0 && n == 4) {
        /* fol <track> <on> <harm: scale steps> <mode: 0 shift, 1 voice>: FOLLOW the chord source */
        eng_set_follow(&s->eng, a[0], a[1], a[2], a[3]);
    } else if (strcmp(op, "fshp") == 0 && n == 4) {
        /* fshp <track> <range: semitones wide, 0 = none> <centre note> <phrase: ENG_PHR_*>: FOLLOW's RNGE and PHRS */
        eng_set_follow_shape(&s->eng, a[0], a[1], a[2], a[3]);
    } else if (strcmp(op, "csrc") == 0 && n == 1) {
        /* csrc <track | -1>: the project's chord source */
        eng_set_chord_src(&s->eng, a[0]);
    } else if (strcmp(op, "cdg") == 0 && n >= 2) {
        /* cdg <first step> <degree...>: the chord source's roots (scale degree, -1 = rest) */
        for (int k = 1; k < n; k++) eng_set_chord_deg(&s->eng, a[0] + k - 1, a[k]);
    } else if (strcmp(op, "dck") == 0 && n == 3) {
        /* dck <track> <lane> <choke group: 0 none, 1 A, 2 B> */
        eng_set_drum_choke(&s->eng, a[0], a[1], a[2]);
    } else if (strcmp(op, "dh") == 0 && n == 11) {
        /* dh <track> <lane> <step> <on> <vel> <len32> <nudge> <cond> <prob> <ratchet> <rvel> */
        eng_set_drum_hit(&s->eng, a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7], a[8], a[9], a[10]);
    } else if (strcmp(op, "dev") == 0 && n >= 3) {
        /* dev <track> <lane> <offset> <vel per step...>: Euclid hits' own velocities (0 = the lane's) */
        eng_set_drum_evel(&s->eng, a[0], a[1], a[2], a + 3, n - 3);
    } else if (strcmp(op, "dlh") == 0 && n == 2 + ENG_MAX_STEPS / 16) {
        /* dlh <track> <lane> <hits on: 8 x 16 bits>: the rest of the lane off */
        uint64_t on[ENG_MAX_STEPS / 64];
        for (int w = 0; w < ENG_MAX_STEPS / 64; w++) on[w] = mask64(a + 2 + 4 * w);
        eng_set_drum_lane_hits(&s->eng, a[0], a[1], on);
    } else if (strcmp(op, "mot") == 0 && n >= 4) {
        /* mot <track> <lane> <from step> <value per step...>: motion values (-32768 = none) */
        eng_set_motion(&s->eng, a[0], a[1], a[2], a + 3, n - 3);
    } else if (strcmp(op, "mclr") == 0 && n == 2) {
        /* mclr <track> <lane, -1 = all>: motion cleared */
        eng_clear_motion(&s->eng, a[0], a[1]);
    } else if (strcmp(op, "mcc") == 0 && n == 5) {
        /* mcc <track> <knob 0-7> <cc> <channel, -1 = the track's> <its own value>: what a CC knob's motion sends */
        eng_set_motion_cc(&s->eng, a[0], a[1], a[2], a[3], a[4]);
    } else if (strcmp(op, "psnap") == 0 && n == 1) {
        /* psnap <track>: its last whole pass, for the UI to read (get_param "pass:<from>"); none yet: the next */
        eng_pass_snap(&s->eng, a[0]);
    } else if (strcmp(op, "mhold") == 0 && n == 2) {
        /* mhold <track> <lanes, bits>: lanes the hand has now (their motion waits) */
        eng_motion_hold(&s->eng, a[0], a[1]);
    } else if (strcmp(op, "dclr") == 0 && n == 1) {
        eng_drum_clear(&s->eng, a[0]);
    } else if (strcmp(op, "dprev") == 0 && n == 3) {
        eng_preview_drum(&s->eng, a[0], a[1], a[2]);
    } else if (strcmp(op, "gl") == 0 && n >= 2) {
        /* gl <track> <offset> <note per step, -1 = rest...>: a piece of Gen's line */
        eng_set_gen_notes(&s->eng, a[0], a[1], a + 2, n - 2);
    } else if (strcmp(op, "atog") == 0 && n == 3) {
        /* atog <track> <note> <vel>: add a note to the pads' arp, or take it out (Shift + pad) */
        eng_arp_toggle(&s->eng, a[0], a[1], a[2]);
    } else if (strcmp(op, "avel") == 0 && n == 2) {
        /* avel <track> <vel>: the pads' arp's velocity (VELO while latched) */
        eng_set_arp_live_vel(&s->eng, a[0], a[1]);
    } else if (strcmp(op, "aclr") == 0 && n == 1) {
        /* aclr <track>: the pads' arp notes gone (clearing an Arp track) */
        eng_arp_clear_live(&s->eng, a[0]);
    } else if (strcmp(op, "ashz") == 0 && n == 3) {
        /* ashz <track> <SHIZ 0..100> <seed>: rhythm and feel inside the arp's runs, new each round */
        eng_set_arp_shiz(&s->eng, a[0], a[1], a[2]);
    } else if (strcmp(op, "aevo") == 0 && (n == 3 || n == 4)) {
        /* aevo <track> <EVOL 0..100> <seed> [<DRIFT 0..100>]: notes inside the arp's runs change (its chords stay); DRIFT: new ones each round */
        eng_set_arp_evol(&s->eng, a[0], a[1], a[2], n == 4 ? a[3] : 0);
    } else if (strcmp(op, "ash") == 0 && n == 2) {
        /* ash <track> <scale steps>: move the pads' arp (TUNE while latched) */
        eng_set_arp_shift(&s->eng, a[0], a[1]);
    } else if (strcmp(op, "latch") == 0 && n == 2) {
        eng_set_latch(&s->eng, a[0], a[1]);
    } else if (strcmp(op, "scl") == 0 && n == 2) {
        /* scl <root> <mask>: the key, for Arp distance */
        eng_set_scale(&s->eng, a[0], a[1]);
    } else if (strcmp(op, "spd") == 0 && n == 2) {
        /* spd <track> <pulses per step> */
        eng_set_speed(&s->eng, a[0], a[1]);
    } else if (strcmp(op, "loop") == 0 && n == 3) {
        /* loop <track> <start> <length> */
        eng_set_loop(&s->eng, a[0], a[1], a[2]);
    } else if (strcmp(op, "mute") == 0 && n == 2) {
        eng_set_mute(&s->eng, a[0], a[1]);
    } else if (strcmp(op, "src") == 0 && n == 1) {
        eng_set_source(&s->eng, a[0]);
        s->join_pending = 1;
    } else if (strcmp(op, "bpm") == 0 && n == 1) {
        eng_set_bpm10(&s->eng, a[0]);
    } else if (strcmp(op, "clko") == 0 && n == 1) {
        s->eng.clock_out = a[0] ? 1 : 0;
    } else if (strcmp(op, "play") == 0 && n == 1) {
        eng_play(&s->eng, a[0]);
    } else if (strcmp(op, "pads") == 0 && n == 2) {
        /* pads <channel> <base>: routing changes release anything held first */
        if (a[0] != s->pads.ch) { roll_stop(s); hold_release(s); }
        pads_set_channel(&s->pads, a[0]);
        int base = a[1] < 0 ? 0 : (a[1] > 96 ? 96 : a[1]);
        for (int i = 0; i < PAD_COUNT; i++) pads_set_note(&s->pads, i, base + i);
    } else if (strcmp(op, "pmap") == 0 && n >= 2) {
        /* pmap first n1 n2 ...: one note for pads first, first+1, ... (-1 = silent) */
        for (int k = 1; k < n; k++) pads_set_note(&s->pads, a[0] + k - 1, a[k]);
    } else if (strcmp(op, "pvel") == 0 && n >= 2) {
        /* pvel first v1 v2 ...: pads first.. play at a fixed velocity (0 = as played) */
        for (int k = 1; k < n; k++) { const int i = a[0] + k - 1; if (i >= 0 && i < PAD_COUNT) s->pad_vel[i] = (uint8_t)(a[k] < 0 ? 0 : a[k] > 127 ? 127 : a[k]); }
    } else if (strcmp(op, "prol") == 0 && n >= 2) {
        /* prol first r1 r2 ...: pads first.. roll their note every r pulses while held (0 = no) */
        for (int k = 1; k < n; k++) { const int i = a[0] + k - 1; if (i >= 0 && i < PAD_COUNT) s->pad_roll[i] = (uint8_t)(a[k] < 0 ? 0 : a[k] > 96 ? 96 : a[k]); }
        if (s->roll_pad >= 0 && !s->pad_roll[s->roll_pad]) roll_stop(s);
    } else if (strcmp(op, "pchd") == 0 && n >= 1) {
        /* pchd <pad> [notes...]: the chord a pad plays */
        pads_set_chord(&s->pads, a[0], a + 1, n - 1);
    } else if (strcmp(op, "phold") == 0 && n == 1) {
        /* phold <0|1>: Chords' HOLD (off: the held chord stops) */
        s->pad_hold = a[0] ? 1 : 0;
        if (!s->pad_hold) hold_release(s);
    } else if (strcmp(op, "pstr") == 0 && n == 1) {
        /* pstr <ms>: strum for live pads */
        int ms = a[0] < 0 ? 0 : (a[0] > 500 ? 500 : a[0]);
        pads_set_strum(&s->pads, ms * s->eng.sample_rate / 1000);
    } else if (strcmp(op, "aud") == 0 && n == 4) {
        /* aud <track> <note> <vel> <on>: Session view, stopped: hear the track's sound */
        eng_audition(&s->eng, a[0], a[1], a[2], a[3]);
    } else if (strcmp(op, "prev") == 0 && n == 2) {
        /* prev <track> <step>: play that step once now (step preview) */
        eng_preview(&s->eng, a[0], a[1]);
    } else if (strcmp(op, "pprev") == 0 && n == 3) {
        /* pprev <track> <seq> <step>: play a GEARS step once now (its preview) */
        eng_preview_poly(&s->eng, a[0], a[1], a[2]);
    } else if (strcmp(op, "dir") == 0 && n == 2) {
        /* dir <track> <0 fwd, 1 rev, 2 ping, 3 pong> */
        eng_set_dir(&s->eng, a[0], a[1]);
    } else if (strcmp(op, "swg") == 0 && n == 1) {
        /* swg <percent>: 50 straight .. 75 */
        eng_set_swing(&s->eng, a[0]);
    } else if (strcmp(op, "grv") == 0 && (n == 3 || n == 4)) {
        /* grv <on> <amount 0..100> <length in 16ths> [<MEL tracks too: 1 (default) / 0 drums only>] */
        eng_set_groove(&s->eng, a[0], a[1], a[2], n == 4 ? a[3] : 1);
    } else if (strcmp(op, "grn") == 0 && n >= 2) {
        /* grn <from> <nudge>...: the groove's timing, 24ths of a 16th */
        eng_set_groove_nud(&s->eng, a[0], a + 1, n - 1);
    } else if (strcmp(op, "grl") == 0 && n >= 2) {
        /* grl <from> <velocity offset>...: its accents */
        eng_set_groove_vel(&s->eng, a[0], a + 1, n - 1);
    } else if (strcmp(op, "rout") == 0 && n == 2) {
        /* rout <channel> <bits>: 1 = USB, 2 = Move's instruments, 3 = both, 4 = the built-in Moono */
        int bits = a[1];
        if ((bits & MO_ROUTE_SYNTH) && !synth_bind(&s->syn, a[0] & 15, 1)) bits &= ~MO_ROUTE_SYNTH;   /* no voice free */
        mo_set_route(&s->out, a[0], bits);                 /* (its notes released where they were) */
        if (!(bits & MO_ROUTE_SYNTH)) synth_bind(&s->syn, a[0] & 15, 0);
    } else if (strcmp(op, "mutm") == 0 && n == 1) {
        /* mutm <0|1|2>: Mutate phrasing, every pass / A-B / A-B-A-C */
        eng_set_mut_mode(&s->eng, a[0]);
    } else if (strcmp(op, "svar") == 0 && n >= 3) {
        /* svar <track> <step> <0 = B | 1 = C> <note...>: a step's variant notes (after its stp) */
        eng_set_step_variant(&s->eng, a[0], a[1], a[2], a + 3, n - 3);
    } else if (strcmp(op, "och") == 0 && n == 2) {
        /* och <track> <channel 0-15>: the MIDI channel the track sends on (default = the track) */
        mo_set_channel(&s->out, a[0], a[1]);
    } else if (strcmp(op, "bank") == 0 && n == 1) {
        /* bank <1|0>: track edits go to the waiting patterns (1) or the playing ones (0) */
        eng_bank_edit(&s->eng, a[0]);
    } else if (strcmp(op, "bclr") == 0 && n == 1) {
        /* bclr <track>: a blank track in the waiting bank */
        eng_bank_clear(&s->eng, a[0]);
    } else if (strcmp(op, "psw") == 0 && n == 3) {
        /* psw <id> <track mask> <when: 0 loop end, 1 bar, 2 next 1/16, 3 now>: switch patterns */
        eng_pattern_switch(&s->eng, a[0], (uint32_t)a[1], a[2]);
    } else if (strcmp(op, "rpt") == 0 && n == 2) {
        /* rpt <track> <pulses>: beat repeat the track's last notes every <pulses> (0 = stop) */
        eng_set_repeat(&s->eng, a[0], a[1]);
    } else if (strcmp(op, "fill") == 0 && n == 1) {
        /* fill <0|1>: Fill held (FILL / !FILL conditions) */
        eng_set_fill(&s->eng, a[0]);
    } else if (strcmp(op, "rpv") == 0 && n == 1) {
        /* rpv <1..100>: beat repeats' velocity % (Session STUTTER: the pad's strike / pressure) */
        eng_set_repeat_vel(&s->eng, a[0]);
    } else if (strcmp(op, "nopf") == 0 && n == 2) {
        /* nopf <track> <0/1>: NoPerf, the Session's song-wide changes leave the track alone */
        eng_set_noperf(&s->eng, a[0], a[1]);
    } else if (strcmp(op, "gtr") == 0 && n == 1) {
        /* gtr <scale steps>: Session TRNS, every MEL track (drums never move) */
        eng_set_gtrans(&s->eng, a[0]);
    } else if (strcmp(op, "ktr") == 0 && n == 2) {
        /* ktr <track> <semitones>: the Performance keyboard's transpose */
        eng_set_ktrans(&s->eng, a[0], a[1]);
    } else if (strcmp(op, "lfo") == 0 && n == 12) {
        /* lfo <track> <on> <shape> <dest> <depth -100..100> <sync> <rate: pulses or ms> <retrig> <unipolar> <cc number> <cc channel, -1 = the track's> <cc base value>: the track's LFO */
        eng_set_lfo(&s->eng, a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7], a[8], a[9], a[10], a[11]);
    } else if (strcmp(op, "sstm") == 0 && n == 3) {
        /* sstm <track> <step> <ms>: that step's strum (after its stp, which clears it) */
        eng_set_step_strum(&s->eng, a[0], a[1], a[2]);
    } else {
        /* Ignored (an older DSP must not break a newer UI), but counted: a
         * command the UI sends and the DSP drops is a bug (status unk). */
        s->unknown_cmds++;
    }
}

/* ---- plugin entry points ---- */

static void *create_instance(const char *module_dir, const char *json_defaults) {
    (void)module_dir; (void)json_defaults;
    seque_t *s = calloc(1, sizeof(*s));
    if (!s) return NULL;
    s->host = g_host;
    mo_init(&s->out, g_host ? g_host->midi_send_external : NULL);
    /* Move's own instruments, as if from an external device (cable 2). */
    mo_set_move_sender(&s->out, g_host ? g_host->midi_inject_to_move : NULL);
    eng_init(&s->eng, &s->out, g_host && g_host->sample_rate > 0 ? g_host->sample_rate : 44100);
    if (g_host) g_moono_host = *g_host;
    g_moono_host.get_bpm = moono_bpm;
    g_moono_host.get_beat_position = moono_beat;
    g_seq = s;
    synth_init(&s->syn, &g_moono_host);
    mo_set_synth(&s->out, synth_event, &s->syn, &s->eng.cur_offset);
    s->eng.step_fn = synth_step; s->eng.step_ctx = &s->syn;   /* per-step Moono values */
    s->join_pending = 1;
    pads_init(&s->pads, &s->out);
    for (int i = 0; i < PAD_COUNT; i++) s->arp_pad[i] = -1;
    s->roll_pad = -1; s->roll_ch = -1;
    s->click_pos = -1;
    s->click_level = 50;
    s->rec_last_p = ENG_STOPPED;
    return s;
}

static void destroy_instance(void *inst) {
    seque_t *s = (seque_t *)inst;
    if (!s) return;
    if (g_seq == s) g_seq = NULL;
    /* Best effort: the host may discard our queued packets on unload, which
     * is why the UI also sends all-notes-off from onUnload(). */
    eng_release_all(&s->eng);
    mo_all_notes_off(&s->out);
    mo_pump(&s->out);
    synth_free(&s->syn);
    free(s);
}

/* Notes played together (a chord): within 3/4 of the track's step, at most a
 * 1/16 (6 pulses), so a run of steps stays separate. */
static double chord_window(int pps) { const double w = 0.75 * pps; return w < 6.0 ? w : 6.0; }

/* ---- Capture ---- */

static void cap_press(seque_t *s, int pad, int track, const int8_t *notes, int n, int vel) {
    if (track < 0) return;
    const double c = eng_clock_pulses(&s->eng), p = eng_now_pulses(&s->eng);
    for (int k = 0; k < n; k++) {
        struct cap_note *e = &s->cap[s->cap_n % CAP_MAX];
        e->track = (int8_t)track; e->note = notes[k]; e->vel = (int8_t)vel; e->pad = (int8_t)pad;
        e->run = s->run_id; e->playing = s->eng.playing; e->p0 = p; e->c0 = c; e->c1 = -1;
        s->cap_n++;
    }
}
static void cap_release(seque_t *s, int pad) {
    const double c = eng_clock_pulses(&s->eng);
    const uint32_t lo = s->cap_n > CAP_MAX ? s->cap_n - CAP_MAX : 0;
    for (uint32_t i = s->cap_n; i-- > lo;) {
        struct cap_note *e = &s->cap[i % CAP_MAX];
        if (e->pad == pad && e->c1 < 0) e->c1 = c;
    }
}

/* One captured note into the queue the UI drains (same format as recording;
 * b bit 15: a stopped capture, the loop grows to fit). */
static void cap_emit(seque_t *s, int track, int step, int nudge, int len32, int note, int vel, int grow, int joins) {
    if (s->capq_tail - s->capq_head >= CAPQ_MAX) return;
    const uint32_t i = s->capq_tail % CAPQ_MAX;
    len32 = len32 < 1 ? 1 : (len32 > 128 ? 128 : len32);
    s->capq_a[i] = recev_a(track, step, nudge, len32);
    if (!joins) s->cap_group = (++s->group_ctr) & 255;
    s->capq_b[i] = recev_b((int)s->cap_group, grow, note, joins, vel);   /* layout: recev.h */
    s->capq_tail++;
    s->cap_last++;
}

/* Capture: the last phrase you played (back to a bar of silence). Playing:
 * if it fits the loop, where it was played; longer, laid out from the page
 * it started on and the loop grows to fit. Stopped: its first note on the
 * loop's first step, at the current tempo, the loop growing to fit.
 * (Before 2026-11-24 evening, playing took the last loop's worth back from
 * the press: commit 177fa54.) */
static void capture(seque_t *s) {
    engine_t *e = &s->eng;
    const int ch = s->pads.ch;
    s->cap_seq++; s->cap_last = 0;
    if (ch < 0) return;
    const eng_track_t *tr = &e->tracks[ch];
    const int pps = tr->pps > 0 ? tr->pps : ENG_PULSES_16TH;
    const double cnow = eng_clock_pulses(e);
    const uint32_t lo = s->cap_n > CAP_MAX ? s->cap_n - CAP_MAX : 0;
    if (e->playing) {
        /* the last phrase in this run of the transport (back to a bar of
         * silence), however long ago it ended */
        uint32_t pf = s->cap_n;
        double pstart = 0, plast = 0;
        for (uint32_t i = s->cap_n; i-- > lo;) {
            const struct cap_note *c = &s->cap[i % CAP_MAX];
            if (c->track != ch || !c->playing || c->run != s->run_id || c->p0 < -0.5 * pps) continue;
            const double end = c->c1 < 0 ? cnow : c->c1;
            if (pf != s->cap_n && pstart - end >= 4 * ENG_PPQN) break;   /* phrase starts: compare clock times */
            if (pf == s->cap_n) plast = c->p0;
            if (pf == s->cap_n || c->c0 < pstart) pstart = c->c0;
            pf = i;
        }
        if (pf == s->cap_n) return;
        const double pfirst = s->cap[pf % CAP_MAX].p0;
        const double loop_p = (double)tr->length * pps;
        /* fits the loop: where it was played (wrapped into the loop, like
         * recording). Longer: laid out from the page it started on, the loop
         * growing to fit (up to 4 pages), bar positions kept. */
        const int fits = plast - pfirst < loop_p;
        const int32_t kbase = (int32_t)floor(floor(pfirst / pps + 0.5) / 16.0) * 16;
        double last_p = ENG_STOPPED; int last_step = 0, last_nudge = 0;
        for (uint32_t i = pf; i < s->cap_n; i++) {
            const struct cap_note *c = &s->cap[i % CAP_MAX];
            if (c->track != ch || !c->playing || c->run != s->run_id || c->p0 < -0.5 * pps) continue;
            int step, nudge, joins = 0;
            if (last_p != ENG_STOPPED && c->p0 >= last_p && c->p0 - last_p < chord_window(pps)) { step = last_step; nudge = last_nudge; joins = 1; }
            else if (fits) eng_rec_place(e, ch, c->p0, &step, &nudge);
            else {
                const double x = c->p0 / pps;
                const int32_t k = (int32_t)floor(x + 0.5);
                nudge = (int)lround((x - k) * 24.0);
                nudge = nudge < -12 ? -12 : (nudge > 12 ? 12 : nudge);
                step = tr->start + (int)(k - kbase);
            }
            if (step >= ENG_MAX_STEPS) break;                 /* past the last page */
            if (!joins && last_p != ENG_STOPPED && step == last_step && c->p0 - last_p < pps) joins = 1;
            last_p = c->p0; last_step = step; last_nudge = nudge;
            const double held = (c->c1 < 0 ? cnow : c->c1) - c->c0;
            cap_emit(s, ch, step, nudge, (int)lround(held / ENG_PULSES_32ND), c->note, c->vel, !fits, joins);
        }
        return;
    }
    /* stopped: this stop's notes, from the start of the last phrase: walk
     * back from the newest note until a bar of silence before the phrase */
    uint32_t first = s->cap_n;
    double phrase_start = 0;
    for (uint32_t i = s->cap_n; i-- > lo;) {
        const struct cap_note *c = &s->cap[i % CAP_MAX];
        if (c->track != ch || c->playing || c->run != s->run_id) continue;
        const double end = c->c1 < 0 ? cnow : c->c1;
        if (first != s->cap_n && phrase_start - end >= 4 * ENG_PPQN) break;
        if (first == s->cap_n || c->c0 < phrase_start) phrase_start = c->c0;
        first = i;
    }
    if (first == s->cap_n) return;
    const double t0 = s->cap[first % CAP_MAX].c0;
    double last_c = ENG_STOPPED; int last_k = 0, last_nudge = 0;
    for (uint32_t i = first; i < s->cap_n; i++) {
        const struct cap_note *c = &s->cap[i % CAP_MAX];
        if (c->track != ch || c->playing || c->run != s->run_id) continue;
        int k, nudge, joins = 0;
        if (last_c != ENG_STOPPED && c->c0 - last_c < chord_window(pps)) { k = last_k; nudge = last_nudge; joins = 1; }
        else {
            const double x = (c->c0 - t0) / pps;
            k = (int)floor(x + 0.5);
            nudge = (int)lround((x - k) * 24.0);
            nudge = nudge < -12 ? -12 : (nudge > 12 ? 12 : nudge);
        }
        if (!joins && last_c != ENG_STOPPED && k == last_k && c->c0 - last_c < pps) joins = 1;
        last_c = c->c0; last_k = k; last_nudge = nudge;
        if (tr->start + k >= ENG_MAX_STEPS) break;      /* past the last page */
        const double held = (c->c1 < 0 ? cnow : c->c1) - c->c0;
        cap_emit(s, ch, tr->start + k, nudge, (int)lround(held / ENG_PULSES_32ND), c->note, c->vel, 1, joins);
    }
}

/* Captured notes move to the UI's ring as it reads (never more than it holds). */
static void cap_drain(seque_t *s) {
    while (s->capq_head != s->capq_tail && s->rec_count - s->rec_acked < REC_RING) {
        const uint32_t q = s->capq_head % CAPQ_MAX, i = s->rec_count % REC_RING;
        s->rec_a[i] = s->capq_a[q]; s->rec_b[i] = s->capq_b[q];
        s->rec_count++; s->capq_head++;
    }
}

/* ---- recording ---- */

static void rec_press(seque_t *s, int pad, int track, const int8_t *notes, int n, int vel) {
    if (!s->rec || track < 0 || n <= 0) return;
    const double p = eng_now_pulses(&s->eng);
    if (p == ENG_STOPPED) return;                         /* stopped: nothing to record */
    /* counting in: only a note just before the downbeat counts (it's step 1, early) */
    if (p < -0.5 * s->eng.tracks[track < 0 ? 0 : track].pps) return;
    int step, nudge, chord = 0;
    /* a chord: the same take, the same track, and within a 1/32 AFTER the last
     * note (a new take restarts the transport, so earlier positions come back) */
    const int pps = s->eng.tracks[track].pps > 0 ? s->eng.tracks[track].pps : ENG_PULSES_16TH;
    const int same_run = s->rec_last_p != ENG_STOPPED && track == s->rec_last_track
        && s->eng_playing_since == s->rec_last_since && p >= s->rec_last_p;
    if (same_run && p - s->rec_last_p < chord_window(pps)) {
        step = s->rec_last_step; nudge = s->rec_last_nudge;   /* played together: one chord, one step */
        chord = 1;
    } else {
        eng_rec_place(&s->eng, track, p, &step, &nudge);
        /* the same step as the note before, in the same pass: still a chord */
        if (same_run && step == s->rec_last_step && p - s->rec_last_p < pps) chord = 1;
    }
    s->rec_last_p = p; s->rec_last_track = track; s->rec_last_step = step; s->rec_last_nudge = nudge;
    s->rec_last_since = s->eng_playing_since;
    s->rec_held[pad].on = 1;
    s->rec_held[pad].track = track; s->rec_held[pad].step = step; s->rec_held[pad].nudge = nudge;
    s->rec_held[pad].vel = vel; s->rec_held[pad].p0 = p; s->rec_held[pad].chord = chord;
    if (!chord) s->rec_last_group = (++s->group_ctr) & 255;
    s->rec_held[pad].group = (int32_t)s->rec_last_group;
    s->rec_held[pad].n = n > 8 ? 8 : n;
    for (int k = 0; k < s->rec_held[pad].n; k++) s->rec_held[pad].notes[k] = notes[k];
}

/* Released (or the transport stopped): its length is how long it was held. */
static void rec_release(seque_t *s, int pad) {
    if (!s->rec_held[pad].on) return;
    s->rec_held[pad].on = 0;
    double p = eng_now_pulses(&s->eng);
    if (p == ENG_STOPPED) p = s->rec_now;                 /* stopped while held: up to the stop */
    double held = p >= s->rec_held[pad].p0 ? p - s->rec_held[pad].p0 : ENG_PULSES_32ND;
    int len32 = (int)lround(held / ENG_PULSES_32ND);
    len32 = len32 < 1 ? 1 : (len32 > 128 ? 128 : len32);
    for (int k = 0; k < s->rec_held[pad].n; k++) {
        const uint32_t i = s->rec_count % REC_RING;
        s->rec_a[i] = recev_a(s->rec_held[pad].track, s->rec_held[pad].step, s->rec_held[pad].nudge, len32);
        s->rec_b[i] = recev_b(s->rec_held[pad].group, 0, s->rec_held[pad].notes[k],
                              k > 0 || s->rec_held[pad].chord, s->rec_held[pad].vel);   /* layout: recev.h */
        s->rec_count++;
    }
}

/* A roll hit, recorded, one 1/32 long. A roll at least a step apart is
 * placed like a press; a faster one goes in the step it falls in (no
 * nudge), and as the hits of one roll share an id, the UI stacks them on
 * that step as ratchets. */
static void rec_roll_hit(seque_t *s, int track, int note, int vel, int32_t pulse, int32_t rate, int chord) {
    if (!s->rec || track < 0 || track >= ENG_TRACKS) return;
    int step, nudge;
    const int pps = s->eng.tracks[track].pps > 0 ? s->eng.tracks[track].pps : ENG_PULSES_16TH;
    if (rate >= pps) eng_rec_place(&s->eng, track, (double)pulse, &step, &nudge);
    else { eng_rec_place(&s->eng, track, (double)pulse - 0.499 * pps, &step, &nudge); nudge = 0; }
    const uint32_t i = s->rec_count % REC_RING;
    s->rec_a[i] = recev_a(track, step, nudge, 1);
    s->rec_b[i] = recev_b((int)s->roll_group, 0, note, chord, vel);
    s->rec_count++;
}
static void roll_drain(seque_t *s) {
    if (s->eng.rhit_head - s->rhit_read > ENG_RHITS) s->rhit_read = s->eng.rhit_head - ENG_RHITS;
    while (s->rhit_read != s->eng.rhit_head) {
        const __typeof__(s->eng.rhit[0]) *h = &s->eng.rhit[s->rhit_read % ENG_RHITS];
        rec_roll_hit(s, h->track, h->note, h->vel, h->pulse, h->rate, h->chord);
        s->rhit_read++;
    }
}

static void on_midi(void *inst, const uint8_t *msg, int len, int source) {
    seque_t *s = (seque_t *)inst;
    if (!s || !msg || len < 1) return;

    if (len == 1) {                          /* realtime: Move's transport */
        if (msg[0] == 0xF8) s->clock_seen++;
        else s->rt_last = msg[0];
        if (msg[0] >= 0xF8) {
            if (msg[0] == 0xFA || msg[0] == 0xFC) s->join_pending = 0;   /* real edges win */
            eng_realtime(&s->eng, msg[0]);
        }
        return;
    }
    if (len < 3) return;

    uint8_t type = msg[0] & 0xF0, d1 = msg[1], d2 = msg[2];

    if (source == MOVE_MIDI_SOURCE_INTERNAL) {
        if (type == 0xB0 && d1 == 49) { s->shift_held = d2 > 0; return; }
        /* a pad's pressure (poly aftertouch): to the pads' MOONO track, for each of the pad's
         * notes (Moono, mono, takes the one it is playing: PRES and the Mod pressure routes) */
        if (type == 0xA0 && d1 >= PAD_FIRST && d1 < PAD_FIRST + PAD_COUNT) {
            /* as channel pressure: Moono is mono, and the note it plays may not be the pad's
             * own (a transpose, the arp); the UI's copy (mpr) waits while these come */
            const int ch = s->pads.ch;
            s->at_seen++; s->at_block = s->blocks;
            roll_press(s, d1 - PAD_FIRST, d2);
            if (ch >= 0 && synth_voice_of(&s->syn, ch) >= 0)
                synth_event(&s->syn, ch, 0, (uint8_t)(0xD0 | (ch & 15)), d2, 0);
            return;
        }
        if ((type == 0x90 || type == 0x80) && d1 >= PAD_FIRST && d1 < PAD_FIRST + PAD_COUNT) {
            s->pads_seen++;
            int i = d1 - PAD_FIRST;
            if (type == 0x90 && d2 > 0) { s->pad_on++; s->last_pad = i; } else s->pad_off++;
            const int ch = s->pads.ch;
            if (s->full_vel && d2 > 0) d2 = 127;
            if (s->pad_vel[i] && type == 0x90 && d2 > 0) d2 = s->pad_vel[i];
            /* Drum: Shift + a pad opens that drum's settings (the UI): silent, not recorded */
            if (ch >= 0 && s->eng.tracks[ch].drum.on && s->shift_held && type == 0x90 && d2 > 0) return;
            if (ch >= 0 && (s->pad_roll[i] || (s->roll_pad >= 0 && s->pad_vel[i]))) {
                /* Drum: a roll pad rolls its drum while held (stopped: plays it
                 * once); a velocity pad while rolling sets the roll's velocity */
                const int on = type == 0x90 && d2 > 0;
                if (!s->pad_roll[i]) { if (on) { s->roll_fixed = 1; eng_roll_vel(&s->eng, ch, d2); } return; }
                /* the pad's note, or its chord (Chords' RHYTHM) */
                int rn[PADS_CHORD_MAX], rc = s->pads.map[i].count;
                for (int k = 0; k < rc; k++) rn[k] = s->pads.map[i].notes[k];
                if (on) {
                    s->roll_held |= 1u << i;
                    if (rc > 0) {                        /* playing: on the grid; stopped: from now, at the tempo */
                        if (s->roll_pad < 0) s->roll_fixed = 0;
                        const int vel = s->roll_pad >= 0 ? s->eng.roll[ch].vel : d2;
                        s->roll_pad = i; s->roll_ch = ch;
                        s->roll_group = (++s->group_ctr) & 255;
                        eng_set_roll_chord(&s->eng, ch, rn, rc, vel, s->pad_roll[i]);
                    }
                } else {
                    s->roll_held &= ~(1u << i);
                    if (i == s->roll_pad) {
                        int j = -1;
                        for (int k = 0; k < PAD_COUNT; k++) if (s->roll_held & (1u << k)) { j = k; break; }
                        if (j >= 0) {                    /* another roll pad still held: its rate, and its own note / chord */
                            int jn[PADS_CHORD_MAX], jc = s->pads.map[j].count;
                            for (int k = 0; k < jc; k++) jn[k] = s->pads.map[j].notes[k];
                            if (jc) eng_set_roll_chord(&s->eng, ch, jn, jc, s->eng.roll[ch].vel, s->pad_roll[j]);
                            else eng_set_roll(&s->eng, ch, s->eng.roll[ch].note, s->eng.roll[ch].vel, s->pad_roll[j]);
                            s->roll_pad = j;
                        }
                        else { const uint32_t held = s->roll_held; roll_stop(s); s->roll_held = held; }
                    }
                }
                return;
            }
            /* Chords' HOLD: a new chord lets the held one go; a chord let go keeps sounding */
            if (s->hold_latched && type == 0x90 && d2 > 0 && s->pads.map[i].count) hold_release(s);
            if (s->pad_hold && !(type == 0x90 && d2 > 0) && s->pads.map[i].count && !(ch >= 0 && s->eng.tracks[ch].arp.on)) {
                s->hold_latched |= 1u << i;
                return;
            }
            if (type == 0x90 && d2 > 0) {
                int8_t pn[8];
                int pc = s->pads.map[i].count > 8 ? 8 : s->pads.map[i].count;
                for (int k = 0; k < pc; k++) pn[k] = (int8_t)s->pads.map[i].notes[k];
                if (ch >= 0 && s->eng.tracks[ch].arp.on && pc > 1) pc = 1;   /* Arp: the pad's note (as fed to the arp) */
                rec_press(s, i, ch, pn, pc, d2);
                cap_press(s, i, ch, pn, pc, d2);
            } else {
                rec_release(s, i);
                cap_release(s, i);
            }
            if (ch >= 0 && s->eng.tracks[ch].arp.on) {          /* Arp track: pads feed the arp */
                /* Shift + pad with nothing held: the UI adds / removes that
                 * note (atog); the pad itself plays nothing, here and now */
                if (type == 0x90 && d2 > 0 && s->shift_held && s->eng.tracks[ch].arp.held == 0) return;
                if (type == 0x90 && d2 > 0) {
                    int note = s->pads.map[i].count ? s->pads.map[i].notes[0] : -1;
                    if (note >= 0) { eng_arp_press(&s->eng, ch, note, d2); s->arp_pad[i] = (int16_t)note; }
                } else if (s->arp_pad[i] >= 0) {
                    eng_arp_release(&s->eng, ch, s->arp_pad[i]);
                    s->arp_pad[i] = -1;
                }
                return;
            }
            /* Euclid, running: a pad only changes the voice's note (the UI
             * sends it); you hear it on the next hit, so notes can be played
             * in live, in time. Stopped: the pad previews it. */
            if (type == 0x90 && d2 > 0) {
                if (ch >= 0 && s->pads.map[i].count) eng_choke(&s->eng, ch, s->pads.map[i].notes[0]);   /* a kit's choke groups, live too */
                if (!(ch >= 0 && s->eng.tracks[ch].euc.on && s->eng.playing)) pads_press(&s->pads, i, d2);
            } else pads_release(&s->pads, i);
        }
        return;
    }
    s->ext_seen++;
}

static void set_param(void *inst, const char *key, const char *val) {
    seque_t *s = (seque_t *)inst;
    if (!s || !key || !val) return;
    if (strcmp(key, "cmd") == 0) {
        if (proto_apply_batch(val, &s->ack, apply_command, s) == PROTO_MALFORMED)
            s->bad_batches++;
    } else if (strncmp(key, "mno:", 4) == 0) {           /* mno:<track>:<key>: that track's Moono */
        char *end; long t = strtol(key + 4, &end, 10);
        if (*end == ':' && t >= 0 && t < 16) synth_set(&s->syn, (int)t, end + 1, val);
    } else if (strcmp(key, "web") == 0) {                /* the browser page: a command, for the UI */
        web_push(&s->web, val);
    } else if (strcmp(key, "web_state") == 0) {          /* the UI: the page's snapshot */
        web_set_state(&s->web, val);
    } else if (strncmp(key, "mnl:", 4) == 0) {           /* mnl:<track>: its per-step Moono values */
        long t = strtol(key + 4, NULL, 10);
        if (t >= 0 && t < 16) synth_locks(&s->syn, (int)t, val);
    }
}

static int get_param(void *inst, const char *key, char *buf, int buf_len) {
    seque_t *s = (seque_t *)inst;
    if (!s || !key || !buf || buf_len <= 0) return -1;
    if (strncmp(key, "syn_ons:", 8) == 0) {             /* syn_ons:<lane>: note-ons a MOONO track's synth was given (tests) */
        long t = strtol(key + 8, NULL, 10);
        return t >= 0 && t < 16 ? snprintf(buf, buf_len, "%u %u", s->syn.ons[t], s->syn.dropped) : -1;
    }
    /* the browser page (Schwung's Tool tab): who we are, its snapshot and when it changed, its commands */
    if (strcmp(key, "module_id") == 0) return snprintf(buf, (size_t)buf_len, "seque");
    if (strcmp(key, "state") == 0) return web_get_state(&s->web, buf, buf_len);
    if (strcmp(key, "rui_poll") == 0) return web_poll(&s->web, buf, buf_len);
    if (strcmp(key, "web_in") == 0) return web_pop(&s->web, buf, buf_len);
    if (strcmp(key, "web_rev") == 0) return snprintf(buf, (size_t)buf_len, "%u %u", s->web.rev, s->web.dropped);
    if (strcmp(key, "moono_tempo") == 0)                 /* what a MOONO track's Sync follows: "<bpm> <beat>" */
        return snprintf(buf, buf_len, "%.2f %.3f", moono_bpm(), moono_beat());
    if (strncmp(key, "mno:", 4) == 0) {                  /* mno:<track>:<key>: that track's Moono */
        char *end; long t = strtol(key + 4, &end, 10);
        return *end == ':' && t >= 0 && t < 16 ? synth_get(&s->syn, (int)t, end + 1, buf, buf_len) : -1;
    }
    if (strcmp(key, "status") == 0) {
        /* trig: tracks that started a note since the last status read (then cleared);
         * pul: clock pulses since start, for per-track playheads at any speed. */
        uint32_t trig = s->eng.trig_mask;
        s->eng.trig_mask = 0;
        /* snd0..3: notes the sequencer is sounding on the pads' track (pads light up) */
        uint32_t snd[4];
        eng_sounding(&s->eng, s->pads.ch, snd);
        /* lfo: each track's LFO shape now, a (low) .. p (high), - = off: the pads' pulse */
        char lfo[ENG_TRACKS + 1];
        for (int t = 0; t < ENG_TRACKS; t++) {
            const lfo_t *l = &s->eng.lfo[t];
            const int v = (int)((lfo_shape(l->shape, l->phase, l->a, l->b) + 1.0f) * 7.5f + 0.5f);
            lfo[t] = l->on ? "abcdefghijklmnop"[v < 0 ? 0 : v > 15 ? 15 : v] : '-';
        }
        lfo[ENG_TRACKS] = 0;
        /* drf: whole pulses each drifting track has slid ("t_p" joined by "."), for the playheads */
        char drf[200]; int dw = 0; drf[0] = 0;
        for (int t = 0; t < ENG_TRACKS && dw < (int)sizeof drf - 16; t++) {
            const int32_t p = (int32_t)floor(s->eng.drift[t]);
            if (p) dw += snprintf(drf + dw, sizeof drf - (size_t)dw, "%s%d_%d", dw ? "." : "", t, (int)p);
        }
        return snprintf(buf, (size_t)buf_len,
            "ver=%d,ack=%u,pong=%d,blk=%u,open=%d,pend=%d,ovf=%u,sent=%u,"
            "pads=%u,ext=%u,clk=%u,rt=%u,bad=%u,padch=%d,pon=%u,poff=%u,non=%u,noff=%u,"
            "play=%d,src=%d,bpm=%d,pos=%d,clko=%d,gates=%d,gov=%u,mutes=%u,pul=%d,trig=%u,"
            "mvok=%d,mvs=%u,mvo=%u,snd0=%u,snd1=%u,snd2=%u,snd3=%u,unk=%u,cin=%d,clk2=%u,rn=%u,cps=%u,cpn=%u,"
            "psi=%d,psp=%d,psq=%d,lpad=%d,psn=%d,lfo=%s,drf=%s",
            SEQUE_DSP_VERSION, s->ack, s->pong, s->blocks,
            mo_open_count(&s->out), mo_pending(&s->out), s->out.overflows, s->out.sent,
            s->pads_seen, s->ext_seen, s->clock_seen, s->rt_last, s->bad_batches, s->pads.ch,
            s->pad_on, s->pad_off, s->out.sent_on, s->out.sent_off,
            s->eng.playing, s->eng.src, (int)(eng_effective_bpm(&s->eng) * 10.0f + 0.5f),
            s->eng.playing ? s->eng.pos : -1, s->eng.clock_out, s->eng.ngates,
            s->eng.gate_overflows, eng_mute_mask(&s->eng),
            s->eng.playing ? s->eng.pulse : -1, trig,
            s->out.move_send ? 1 : 0, s->out.move_sent, s->out.move_overflows,
            snd[0], snd[1], snd[2], snd[3], s->unknown_cmds, eng_counting(&s->eng), s->clicks, s->rec_count, s->cap_seq, s->cap_last,
            s->eng.sw_done_id, s->eng.sw_done_pulse, s->eng.sw_at >= 0 ? s->eng.sw_id : 0, s->last_pad, (int)s->eng.snap.id, lfo, drf);
    }
    if (strncmp(key, "pass:", 5) == 0) {
        /* pass:<from>: the snapshot (psnap), items from `from` on, as many as fit:
         * notes first (u_len_note_vel), then CCs (u_num_ch_val), joined by "." */
        const int from = atoi(key + 5);
        const eng_pass_t *p = &s->eng.snap.p;
        int w = snprintf(buf, (size_t)buf_len, "id=%d,t=%d,ok=%d,pl=%d,pps=%d,n=%d,c=%d,f=%d,d=",
                         (int)s->eng.snap.id, (int)s->eng.snap.track, (int)s->eng.snap.ok, (int)s->eng.snap.plen,
                         (int)s->eng.snap.pps, (int)p->n, (int)p->ncc, from);
        int k = from, first = 1;
        for (; k < p->n + p->ncc && w > 0 && w < buf_len - 32; k++) {
            if (k < p->n) w += snprintf(buf + w, (size_t)(buf_len - w), "%s%d_%d_%d_%d", first ? "" : ".", (int)p->note[k].u, (int)p->note[k].len, (int)p->note[k].note, (int)p->note[k].vel);
            else { const eng_pass_cc_t *c = &p->cc[k - p->n]; w += snprintf(buf + w, (size_t)(buf_len - w), "%s%d_%d_%d_%d", first ? "" : ".", (int)c->u, (int)c->num, (int)c->ch, (int)c->val); }
            first = 0;
        }
        if (w > 0 && w < buf_len - 12) w += snprintf(buf + w, (size_t)(buf_len - w), ",k=%d", k);
        return w;
    }
    if (strcmp(key, "rec") == 0) {
        /* n = events made so far; aK / bK = event K % 16:
         * a = track<<24 | step<<16 | (nudge+12)<<8 | len32, b = note<<8 | vel */
        int w = snprintf(buf, (size_t)buf_len, "n=%u", s->rec_count);
        for (int k = 0; k < REC_RING && w > 0 && w < buf_len; k++)
            w += snprintf(buf + w, (size_t)(buf_len - w), ",a%d=%u,b%d=%u", k, s->rec_a[k], k, s->rec_b[k]);
        return w;
    }
    if (strcmp(key, "module_id") == 0) return snprintf(buf, (size_t)buf_len, "seque");
    return -1;
}

static int get_error(void *inst, char *buf, int buf_len) {
    (void)inst;
    if (buf && buf_len > 0) buf[0] = '\0';
    return 0;
}

/* The click: ~40 ms of a sine (1 kHz, 1.5 kHz on the bar) with a fast decay,
 * added to Move's output. A count-in click always sounds; a beat click only
 * with the metronome on. */
#define CLICK_MS 40
static void render_click(seque_t *s, int16_t *out, int frames, int sr) {
    engine_t *e = &s->eng;
    int start = -1;
    if (e->click_due && (e->click_countin || s->metro)) { start = e->click_at; s->click_accent = e->click_due == 2; }
    e->click_due = 0;
    if (!out || frames <= 0 || sr <= 0) return;
    const int len = sr * CLICK_MS / 1000;
    const double amp = 0.45 * 32767.0 * s->click_level / 100.0;
    for (int n = 0; n < frames; n++) {
        if (n == start) { s->click_pos = 0; s->click_phase = 0; s->clicks++; }
        if (s->click_pos < 0) continue;
        const double f = s->click_accent ? 1500.0 : 1000.0;
        const double env = exp(-(double)s->click_pos / (sr * 0.008));
        double v = amp * env * sin(s->click_phase);
        s->click_phase += 2.0 * 3.14159265358979 * f / sr;
        int32_t l = out[2 * n] + (int32_t)v, r = out[2 * n + 1] + (int32_t)v;
        out[2 * n] = (int16_t)(l > 32767 ? 32767 : (l < -32768 ? -32768 : l));
        out[2 * n + 1] = (int16_t)(r > 32767 ? 32767 : (r < -32768 ? -32768 : r));
        if (++s->click_pos >= len) s->click_pos = -1;
    }
}

static void render_block(void *inst, int16_t *out_lr, int frames) {
    if (out_lr && frames > 0) memset(out_lr, 0, (size_t)frames * 2 * sizeof(int16_t));
    seque_t *s = (seque_t *)inst;
    if (!s) return;
    s->blocks++;

    const host_api_v1_t *h = s->host;
    float bpm = (h && h->get_bpm) ? h->get_bpm() : 120.0f;

    /* FOLLOW: if Move was already playing when we loaded (or switched to
     * FOLLOW), we missed its Start. Join at Move's current position once. */
    if (s->join_pending && s->eng.src == ENG_SRC_FOLLOW) {
        s->join_pending = 0;
        if (h && h->get_clock_status && h->get_clock_status() == MOVE_CLOCK_STATUS_RUNNING &&
            h->get_beat_position) {
            double beats = h->get_beat_position();
            if (beats >= 0.0) eng_join(&s->eng, (int32_t)(beats * ENG_PPQN));
        }
    }

    {   /* which MOONO tracks play two notes (Voice Duo / Para): the engine lets theirs overlap */
        uint16_t multi = 0, own = 0;                               /* ... and which are DFAMs: seque's sequences leave them alone */
        for (int i = 0; i < SYN_VOICES; i++) {
            if (!s->syn.v[i].inst || s->syn.v[i].lane < 0 || s->syn.v[i].lane >= 16) continue;
            const uint16_t bit = (uint16_t)(1u << s->syn.v[i].lane);
            if (moono_host_multi(s->syn.v[i].inst)) multi |= bit;
            if (moono_host_dfam(s->syn.v[i].inst)) own |= bit;
            moono_host_mute(s->syn.v[i].inst, s->eng.tracks[s->syn.v[i].lane].muted);
        }
        s->eng.synth_multi = multi; s->eng.synth_own = own;
    }
    eng_block(&s->eng, frames, bpm);
    render_click(s, out_lr, frames, h ? h->sample_rate : 44100);
    { const double p = eng_now_pulses(&s->eng); if (p != ENG_STOPPED) s->rec_now = p; }
    if (s->eng.playing != s->was_playing) s->run_id++;            /* a start or a stop: a new run */
    cap_drain(s);
    roll_drain(s);
    if (s->eng.playing && !s->was_playing) s->eng_playing_since++;   /* a (re)start */
    s->was_playing = s->eng.playing;
    pads_block(&s->pads, frames);
    synth_render(&s->syn, out_lr, frames);   /* the built-in Moono: each note at its sample, into Move's output like the click */
    mo_pump(&s->out);
}

static plugin_api_v2_t g_api = {
    .api_version      = MOVE_PLUGIN_API_VERSION_2,
    .create_instance  = create_instance,
    .destroy_instance = destroy_instance,
    .on_midi          = on_midi,
    .set_param        = set_param,
    .get_param        = get_param,
    .get_error        = get_error,
    .render_block     = render_block,
};

plugin_api_v2_t *move_plugin_init_v2(const host_api_v1_t *host) {
    g_host = host;
    return &g_api;
}
