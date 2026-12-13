/*
 * Sequencer engine: clock, transport, 16 tracks of polyphonic steps, gates.
 *
 * Pure (no host calls): the plugin feeds it render blocks, Move's realtime
 * bytes and the current host tempo, and it emits MIDI through midi_out.
 * Unit-tested natively (tests/c/test_engine.c).
 *
 * Time base: 24 pulses per quarter note (MIDI clock resolution). Each track
 * has its own speed in pulses per step: 1/32 = 3, 1/16T = 4, 1/16 = 6,
 * 1/8T = 8, 1/8 = 12, 1/4T = 16, 1/4 = 24, 1/2 = 48, 1 bar = 96.
 *   - INTERNAL: pulses come from a sample counter at our own tempo, so the
 *     tempo never drifts; each event is late by at most one render block.
 *   - FOLLOW (Move): pulses are Move's own 0xF8 clock, so seque starts,
 *     stops and stays in phase with Move (and with whatever Move follows:
 *     Link or external clock). After Start (0xFA) the FIRST 0xF8 is the
 *     downbeat (Schwung measured this: beats sit at pulse 24N+1).
 *
 * Track t plays on MIDI channel t (track 1 = channel 1).
 * Gates (note lengths) are timed in samples from the current tempo. Each
 * step has its own length in 1/32 notes (absolute: 8 = a quarter note,
 * 128 = four bars), whatever the track's speed.
 */
#ifndef SEQUE_ENGINE_H
#define SEQUE_ENGINE_H

#include <stdint.h>
#include "midi_out.h"
#include "arp.h"
#include "euclid.h"
#include "poly.h"
#include "lfo.h"

#define ENG_TRACKS      16
#define ENG_MAX_STEPS   128         /* 8 pages of 16 */
#define ENG_STEP_NOTES  8
#define ENG_MAX_GATES   512
#define ENG_PPQN        24
#define ENG_PULSES_16TH 6
#define ENG_LEN_MAX     128         /* 1/32 notes: 16 quarter notes */
#define ENG_LEN_INF     255         /* a step's LEN = INF: held until its step changes, the track mutes or Stop */
#define ENG_GATE_INF    0x7FFFFFFF  /* an INF note's gate (never counts down to 0 in a session) */
#define ENG_PULSES_32ND 3
/* Motion (user 2026-12-05): a track's controls recorded per step into its
 * pattern, played back as its steps come round (every mode). Lanes: the 8 CC
 * knobs (by knob: the CC is the knob's, mcc), the keyboard's transpose (scale
 * steps), LFO depth, LFO rate (the DSP's units: pulses or ms), FOLLOW's HARM,
 * HUM, the Session's song keyboard (this track's, in place of the live one).
 * A step without a value: the control's own setting again. */
#define ENG_MOT_LANES   14
#define ENG_MOT_NONE    (-32768)
enum { ENG_MOT_CC0 = 0, ENG_MOT_TRANS = 8, ENG_MOT_LDEP, ENG_MOT_LRATE, ENG_MOT_HARM, ENG_MOT_HUM, ENG_MOT_SONG };
#define ENG_NUDGE_MAX   23          /* micro-timing, 24ths of a step, either way */
#define ENG_MAX_PENDING 2048        /* nudged / ratcheted note-ons waiting to fire */
#define ENG_RATCHET_MAX 8
/* Ratchets: the hits divide the step evenly. Their velocities follow a straight
 * line set by the ratchet velocity curve, -100..+100: 0 = flat, + = fade in
 * (the last hit at the step's velocity, the first at (1 - c) of it), - = fade
 * out (the first at the step's velocity). Never below 1. */
int eng_ratchet_vel(int vel, int hits, int h, int curve);

/*
 * A step plays if its CONDITION passes AND its PROBABILITY roll does.
 * Conditions (index stored per step; the UI builds the same list in the same
 * order, src/lib/model.mjs CONDITIONS; test_engine pins it):
 *   0            always
 *   1..2         FILL !FILL (Fill held / not held, Performance)
 *   3..6         PRE !PRE 1ST !1ST
 *   7..41        A:B, for B = 2..8, A = 1..B (1:2 2:2 1:3 2:3 3:3 ... 8:8)
 * Probability: percent, 1..100 (100 = always).
 * PRE: the last step on this track with a condition or a probability below
 * 100 played. Steps with PRE / !PRE don't change it.
 * 1ST: the track's first pass since Play. A:B: pass A of every B.
 */
enum {
    ENG_COND_ALWAYS = 0, ENG_COND_FILL, ENG_COND_NFILL, ENG_COND_PRE, ENG_COND_NPRE, ENG_COND_FIRST, ENG_COND_NFIRST,
    ENG_COND_AB = 7, ENG_COND_COUNT = 42
};

enum { ENG_SRC_FOLLOW = 0, ENG_SRC_INTERNAL = 1 };

/* Play direction. PING = forward then back, PONG = back then forward; the end
 * steps play once per turn. */
enum { ENG_DIR_FWD = 0, ENG_DIR_REV = 1, ENG_DIR_PING = 2, ENG_DIR_PONG = 3 };
/* Which step of a loop of `len` plays at track position `p` (0, 1, 2, ...). */
int eng_dir_index(int dir, int32_t p, int len);

#define ENG_SUB 6                  /* points a step for step_fn (a 1/16 = 6 pulses) */

typedef struct {
    uint8_t count;                  /* notes on this step, 0 = empty */
    uint8_t vel;
    uint8_t len32;                  /* note length in 1/32 notes, 1..128 (8 = a quarter) */
    int8_t  nudge;                  /* micro-timing in 24ths of a step, -23..+23 */
    uint8_t cond;                   /* trig condition, ENG_COND_* list index */
    uint8_t prob;                   /* probability, percent 1..100 */
    uint8_t ratchet;                /* hits per step, 1..8 */
    int8_t  rvel;                   /* ratchet velocity curve, -100..+100 */
    uint8_t aptn;                   /* Arp: this step's pattern, 0 = the track's, else pattern + 1 */
    uint8_t arng;                   /* Arp: this step's octave range, 0 = the track's, else 1..4 */
    uint16_t strum_ms;              /* this step's strum: delay between its notes, low to high */
    int8_t  notes[ENG_STEP_NOTES];
    uint8_t vcount[2];              /* Mutate phrasing: the step's B / C notes (0 = plays its own) */
    int8_t  vnotes[2][ENG_STEP_NOTES];
} eng_step_t;

/* An arp run: notes arpeggiated from `start` (arp clock pulses) for `len`. */
typedef struct {
    int32_t active, start, len;     /* len < 0 = until stopped (live pads) */
    int8_t  notes[ARP_MAX_NOTES];
    int32_t n, vel, ptrn, range;
    uint32_t rng;
    int8_t  pend[ARP_MAX_NOTES];    /* Shift + pad edits waiting for the next round */
    int32_t pend_n, pend_set;
} eng_arp_run_t;

typedef struct {
    int32_t on;                     /* the track is in Arp mode */
    int32_t ptrn, spd, range, dist, steps, gate;   /* pattern, pulses per arp note, octaves, distance, cycles, gate % */
    int32_t latch;
    eng_arp_run_t step;             /* the playing step's chord */
    eng_arp_run_t live;             /* the pads (held, or latched) */
    int32_t held;                   /* pads physically down */
    int32_t live_shift;             /* the pads' arp moved this many scale steps (TUNE while latched) */
    int32_t shiz, shiz_seed;        /* SHIZ 0..100 on its runs: accents, ghosts, rests, ratchets, fills, new each round */
    int32_t evo, evo_seed, evo_drift; /* EVOL 0..100 on its runs (step and pads' arps): notes inside the run change; DRIFT 0..100: new dice each round */
} eng_arp_t;

/* Drum mode (a Move drum kit): 16 lanes, one drum (note) each. A lane plays
 * its hand-placed hits on the track's steps (loop, direction, rate, swing,
 * as Notes), or, with Euclid steps set, its own Euclidean pattern (that many
 * steps long, so lanes can phase). */
#define ENG_DRUM_LANES 16
#define ENG_RHITS 32
#define ENG_HUM_MAX 16
#define ENG_GROOVE_LEN 32          /* GROOVE: up to 2 bars of 16ths */
enum { ENG_HUM_KICK = 0, ENG_HUM_SNARE, ENG_HUM_HAT, ENG_HUM_PERC, ENG_HUM_TOM, ENG_HUM_CYMBAL, ENG_HUM_ROLE_TIGHT, ENG_HUM_ROLES };
typedef struct {
    uint8_t on, vel, len32, cond, prob, ratchet;
    int8_t  nudge, rvel;
} eng_hit_t;
typedef struct {
    int8_t   note;
    uint8_t  vel, len32, prob;      /* the lane's: Euclidean hits play vel / len32; prob scales every hit's */
    uint8_t  mute;
    int8_t   shift;                 /* lane shift, 24ths of a step (early -, late +) */
    uint8_t  esteps;                /* Euclid: steps (0 = a hand-programmed lane) */
    uint64_t epat;                  /* Euclid: its hits, bit i = step i */
    uint64_t accent[ENG_MAX_STEPS / 64];   /* accented hits, bit i = step i: hand = by step, Euclid = by its step */
    uint8_t  role;                  /* HUM: ENG_HUM_* (how this drum is humanized) */
    uint8_t  choke;                 /* choke group: 0 none, 1 A, 2 B (a drum cuts the others in its group) */
    uint8_t  evel[ENG_MAX_STEPS];   /* Euclid: a hit's own velocity by its step (0 = the lane's); cleared when the pattern changes */
    eng_hit_t hits[ENG_MAX_STEPS];
} eng_lane_t;

typedef struct {
    int32_t channel;
    int32_t pps;                    /* speed: pulses per step (6 = 1/16) */
    int32_t fresh;                  /* first step since start/join: early notes on time */
    int32_t dir;                    /* ENG_DIR_*: play direction */
    int32_t start;                  /* loop start step */
    int32_t length;                 /* loop length, steps (start + length <= ENG_MAX_STEPS) */
    int32_t muted;
    int32_t pre;                    /* did the last conditional step on this track play (PRE) */
    int32_t origin;                 /* the pulse its steps count from (a pattern switch restarts it) */
    eng_arp_t arp;
    struct {                        /* Euclid: two voices instead of steps */
        int32_t on, op;             /* op: EUC_* (where both hit at once) */
        struct { int32_t steps, vel, len32, pps, n; int8_t notes[8]; uint64_t pattern, mute;
                 int32_t play, pos, range; uint32_t rng; int8_t last; } v[2];   /* play: 0 PULSE (all notes), else an arp pattern + 1 (one note a hit; pos runs free, from Play) */
        int32_t spice, sseed, sfocus;   /* SPICE 0..100 on its hits (its dice, FOCUS towards the loop's end) */
    } euc;
    struct {                        /* Gen: a generated line (the UI makes it) instead of steps */
        int32_t on, vel, len32, pps, steps;
        int8_t notes[64];           /* -1 = a rest */
        uint64_t mute;
    } gen;
    struct {                        /* POLY: two 4-step sequencers moved by four clock dividers */
        int32_t on, vel, len32, pps;
        int div[4], route[4];       /* ÷1..16 of pps; route bits 1 = S1, 2 = S2 */
        int8_t notes[2][4];         /* -1 = muted */
        uint8_t vel_of[2][4];       /* a step's own velocity, 0 = vel */
        int32_t pos[2];             /* steps moved since the origin */
    } poly;
    int32_t accent;                 /* velocity added to accented hits (Drum ACNT, Euclid ACC) */
    int32_t follow, harm;           /* FOLLOW: moves with the chord source's root (scale steps), + its own interval */
    int32_t fmode;                  /* FOLLOW: 0 SHIFT (the melody moves by the root), 1 VOICE (each note to the nearest chord note) */
    int32_t frange, fcentre, fphrase;   /* FOLLOW: RNGE zone (semitones wide, 0 = none) round fcentre; PHRS shape (ENG_PHR_*) */
    int32_t hum;                    /* HUM, 0 = off .. ENG_HUM_MAX: a Drum kit, or a DRUM-type track (Notes / Chords / Euclid) */
    int32_t trole;                  /* a DRUM-type track's HUM role (ENG_HUM_*; Drum kits: per lane) */
    int32_t mel;                    /* a MEL track (trole sent as -1): GROOVE only when it's for MEL too */
    struct {                        /* Drum mode: lanes instead of steps */
        int32_t on;
        eng_lane_t lane[ENG_DRUM_LANES];
    } drum;
    eng_step_t steps[ENG_MAX_STEPS];
    uint16_t mot_on;                /* motion: lanes with any value (bit per lane) */
    int16_t  mot[ENG_MOT_LANES][ENG_MAX_STEPS];   /* ENG_MOT_NONE = no value on that step */
} eng_track_t;

typedef struct {
    int8_t  ch;
    int8_t  note;
    int32_t remain;                 /* samples until note-off */
    int16_t step1;                  /* an INF note: its step + 1 (0 = a timed note) */
    int32_t stale;                  /* an INF note its step is playing again: samples left to be played again, else it stops (0 = not waiting) */
} eng_gate_t;

typedef struct {
    int8_t  ch, note, vel;
    int8_t  drifted;                /* DRIFT's delay is already in it */
    int32_t delay;                  /* samples until the note-on */
    int32_t len;                    /* gate, samples */
    int16_t step1;                  /* an INF note: its step + 1 (0 = timed) */
    int32_t ct1;                    /* pass capture: its place on the track (1/24 pulses, swing / GROOVE left out) + 1; 0 = when it sounds */
} eng_pending_t;

/* Pass capture (user 2026-12-05): each track logs what it actually played,
 * its last whole loop pass kept, so Shift + Capture can write it as plain
 * notes: every transpose, FOLLOW / HARM, HUM, EVOL / SHIZ, the LFO and the
 * probability / condition rolls already in. Places in 1/24 pulses from the
 * pass's start, the song's swing / GROOVE left out (they stay on); CC: the
 * last value sent in each step. */
#define ENG_PASS_NOTES  384
#define ENG_PASS_CCS    256
#define ENG_PASS_U      24          /* units a pulse */
typedef struct { int32_t u; int16_t len; int8_t note, vel; } eng_pass_note_t;   /* len: 1/24 pulses, -1 = INF */
typedef struct { int32_t u; int8_t num, ch, val, pad; } eng_pass_cc_t;          /* ch -1 = the track's */
typedef struct {
    int32_t pass, epoch;            /* which pass of which run (-1 = empty) */
    int32_t n, ncc;
    eng_pass_note_t note[ENG_PASS_NOTES];
    eng_pass_cc_t cc[ENG_PASS_CCS];
} eng_pass_t;

typedef struct {
    midi_out_t *out;
    int32_t sample_rate;

    /* settings */
    int32_t src;                    /* ENG_SRC_* */
    int32_t bpm10;                  /* internal tempo, tenths of a BPM */
    int32_t clock_out;              /* send MIDI clock (own, or Move's forwarded) */
    int32_t swing;                  /* 50 = straight .. 75: every second step of a track is late */
    struct {                        /* GROOVE (user 2026-12-04): a timing / velocity table per 16th, */
        int32_t on, amount, len;    /* replacing Swing on steps (Notes, Chords, Drum kits); amount 0..100 */
        int32_t mel;                /* 1: MEL tracks too (default); 0: drums only (kits, DRUM-type tracks) */
        int8_t nud[ENG_GROOVE_LEN]; /* 24ths of a 16th, at amount 100 */
        int8_t vel[ENG_GROOVE_LEN]; /* velocity offset, at amount 100 */
    } groove;
    int32_t mut_mode;               /* Mutate phrasing: 0 every pass, 1 A-B, 2 A-B-A-C (B / C = the steps' variants) */

    eng_track_t tracks[ENG_TRACKS];
    /* Pattern switching: the next patterns wait in a second bank (edited
     * between `bank 1` and `bank 0`); a switch swaps them in at an exact pulse. */
    eng_track_t bank[ENG_TRACKS];
    int32_t bank_edit;              /* edits go to the bank, not the playing tracks */
    int32_t sw_id, sw_at, sw_restart;   /* a waiting switch: id, pulse (-1 = none), restart the loops */
    uint32_t sw_mask;
    int32_t sw_done_id, sw_done_pulse;  /* the last switch made (for the UI) */

    /* transport */
    int32_t playing;
    int32_t pulse;                  /* pulses since start; -1 = waiting for the downbeat */
    int32_t pos;                    /* 1/16 steps since start, -1 = none yet */
    double  phase;                  /* INTERNAL: samples accumulated toward the next pulse */
    float   host_bpm;               /* FOLLOW: Move's tempo, for gate lengths */

    eng_gate_t gates[ENG_MAX_GATES];
    int32_t ngates;
    eng_pending_t pending[ENG_MAX_PENDING];
    int32_t npending;
    uint32_t rng;                   /* probability rolls */
    int32_t apulse;                 /* the arp clock: transport pulses while playing, free-running when stopped */
    double  free_phase;             /* stopped: samples toward the next free arp pulse */
    int32_t root;                   /* key, for Arp distance */

    /* Clicks (metronome, count-in): the engine says when, seque.c sounds them. */
    int32_t click_due;              /* 0 none, 1 beat, 2 bar (accent); the caller clears it once sounded */
    int32_t click_countin;          /* the due click is a count-in click (always heard) */
    int32_t click_at;               /* its sample offset in the block */
    int32_t cur_offset;             /* sample offset of the pulse being run */
    /* Count-in: the transport runs from pulse -total; steps start at pulse 0.
     * INTERNAL starts at once; FOLLOW arms it for Move's next Start. */
    int32_t countin_total;          /* pulses of the count-in in progress (or armed) */
    int32_t countin_arm;            /* FOLLOW: count in when Move starts */
    int32_t since_pulse;            /* FOLLOW: samples since Move's last clock pulse */
    /* FOLLOW: Move's tempo measured from its clock (get_bpm can be stale). */
    float   clock_bpm;              /* 0 = not measured yet */
    int32_t clk_acc, clk_n;
    uint16_t scale_mask;            /* bit k = pitch class root+k in the scale */

    /* Performance, live (per track, not part of a pattern) */
    int32_t fill;                   /* Fill held: FILL steps play, !FILL ones don't */
    int32_t ktrans[ENG_TRACKS];     /* the keyboard: scale steps added to what the sequence plays */
    int32_t gtrans;                 /* Session TRNS: scale steps added to every MEL track (drums never move) */
    uint8_t noperf[ENG_TRACKS];     /* NoPerf (track settings): the Session's song-wide changes leave it alone */
    int32_t rep_pct;                /* beat repeats' velocity, % (Session STUTTER: the pad's strike / pressure); 100 = as captured */
    /* FOLLOW: the project's chord source track (-1 = none), each of its steps'
     * chord root in scale steps from home, octaves included (ENG_CHORD_REST =
     * a rest: the last chord holds) */
    int32_t csrc, clast;
    int8_t  cdeg[ENG_MAX_STEPS];
    lfo_t   lfo[ENG_TRACKS];        /* each track's LFO (the track's, not a pattern's) */
    double  drift[ENG_TRACKS];      /* DRIFT: pulses the track has slid late (- = early); 0 at Play */
    int32_t no_drift;               /* play_note: this note's drift delay is done */
    int32_t pend_elapsed;           /* run_pending: frames being counted down now */
    int32_t feel_late;              /* Arp / Euclid / Gen / GEARS: swing or GROOVE delay for the notes played now (tick_feel) */
    /* Motion, live (per track): the CC knobs' CCs, lanes held off while the
     * hand has them (a knob touched, a key held), CC glides to the next
     * step's value, and the live values motion replaced (back at Stop). */
    struct { int8_t num, ch; int16_t base; } mcc[ENG_TRACKS][8];   /* ch -1 = the track's; base: the knob's own value (-1 unknown) */
    uint32_t msong_on;              /* tracks playing a recorded song transpose (msong) instead of gtrans */
    int32_t  msong[ENG_TRACKS];
    uint16_t mot_hold[ENG_TRACKS];
    struct { int16_t from, to, last; int32_t at, len; } mgl[ENG_TRACKS][8];   /* len 0 = none; last: the value sent (-1 none) */
    uint16_t mot_saved[ENG_TRACKS]; /* lanes whose live value is kept in mot_live */
    /* Pass capture: three passes a track (the last whole one, this one, the next's early notes) */
    eng_pass_t pass[ENG_TRACKS][3];
    int32_t pass_epoch[ENG_TRACKS], pass_from[ENG_TRACKS], pass_done[ENG_TRACKS], pass_key[ENG_TRACKS], pass_last_tp[ENG_TRACKS];
    int32_t pass_arm;               /* track waiting for its next whole pass (-1 none) */
    int32_t sched_feel;             /* schedule_step: the swing / GROOVE part of its delay (left out of ct1) */
    int32_t cap_ct1;                /* play_note: the note's ct1 (run_pending) */
    struct { int32_t id, track, ok, plen, pps; eng_pass_t p; } snap;   /* the pass the UI reads */
    int32_t mot_live[ENG_TRACKS][ENG_MOT_LANES];
    int32_t cur_step1;              /* play_note: the INF step this note is from (+1; 0 = none) */
    int32_t cur_tp[ENG_TRACKS];     /* this pulse's position for each track (pulses from its origin, after DRIFT; -1 = none) */
    int32_t last_tp[ENG_TRACKS];    /* the last position run: DRIFT never runs one twice or skips one */
    int32_t catchup[ENG_TRACKS];    /* running a position DRIFT passed: it's due now, not later */
    struct {                        /* beat repeat: while held, the track's last notes repeat */
        int32_t rate;               /* pulses between hits, 0 = off */
        int32_t start;              /* the pulse it (re)started on */
        int32_t n, vel;
        int8_t  notes[ENG_STEP_NOTES];
    } rep[ENG_TRACKS];
    struct { int32_t pulse, n, vel; int8_t notes[ENG_STEP_NOTES]; } last[ENG_TRACKS];   /* the notes a track last started */
    int32_t repeating;              /* play_note: a repeat hit (not remembered as "last") */
    /* Rolls (Drum mode's roll pads; Chords' RHYTHM): the note, or chord,
     * every `rate` pulses, on the grid (pulse % rate == 0), while held. Each
     * note of a hit is also queued (rhit) so recording can write it. */
    struct { int32_t rate, note, vel, n; int8_t notes[ENG_STEP_NOTES]; double free; } roll[ENG_TRACKS];   /* note = notes[0]; free: stopped, samples since the last hit */
    struct { int32_t track, note, vel, pulse, rate, chord; } rhit[ENG_RHITS];   /* chord: a 2nd+ note of the same hit */
    uint32_t rhit_head;

    /* Stop sweep: after Stop, every note the sequencer played is released
     * AGAIN (a note-off for each, twice, ~30 ms and ~250 ms later), so gear
     * that missed or re-received a packet doesn't hang on to a note. */
    uint32_t played[ENG_TRACKS][4]; /* lane x note bits since the sweep last ran */
    int32_t sweep_in[2];            /* samples until each sweep, -1 = none */

    uint32_t steps_fired;
    uint32_t trig_mask;             /* tracks that started a note since the UI last asked */
    uint16_t synth_multi;           /* MOONO tracks whose Moono plays two notes (Duo / Para): no mono cut */
    uint32_t gate_overflows;

    /* seque: each step as it comes round (track, step index, sample offset in the block; index
     * -1 = Stop), for the built-in Moono's per-step values. NULL: none. */
    void (*step_fn)(void *ctx, int track, int idx, int at);   /* idx: step * ENG_SUB + sub (each pulse); -1 = Stop */
    int8_t step_sub[16];                   /* (the last sub-step it was given, a track) */
    void *step_ctx;
} engine_t;

void eng_init(engine_t *e, midi_out_t *out, int sample_rate);

/* settings and edits (from UI commands) */
void eng_set_source(engine_t *e, int src);
void eng_set_bpm10(engine_t *e, int bpm10);
/* Replace a step: velocity, length (1/32 notes), nudge (24ths of a
 * step, negative = early), condition, probability (%), ratchets, ratchet
 * velocity curve, notes;
 * n == 0 clears it. */
void eng_set_step(engine_t *e, int track, int index, int vel, int len32, int nudge,
                  int cond, int prob, int ratchet, int rvel, const int32_t *notes, int n);
/* Arp per-step overrides: pattern (0 = track's, else pattern + 1), range (0 = track's). */
void eng_set_step_arp(engine_t *e, int track, int index, int aptn, int arng);

/* Arp mode for a track: on/off, pattern, speed (pulses per arp note), octave
 * range, distance (scale steps per cycle), cycles before wrapping, gate %. */
void eng_set_arp(engine_t *e, int track, int on, int ptrn, int spd, int range, int dist, int steps, int gate);
void eng_set_latch(engine_t *e, int track, int on);
/* Euclid: on/off and the boolean; a voice (0 = A, 1 = B): hits over steps,
 * rotated; velocity, length (1/32 notes), pulses per step, a mask of hits
 * muted by hand (bit i = step i), and the notes each hit plays (a chord, up
 * to 8). */
void eng_set_euc(engine_t *e, int track, int on, int op);
/* Gen: on/off, velocity, length (1/32 notes), pulses per step, its steps (up
 * to 64), a mask of steps muted by hand; the line is sent in pieces: notes
 * from `offset` (one per step, -1 = rest). */
void eng_set_gen(engine_t *e, int track, int on, int vel, int len32, int pps, int steps, uint64_t mute);
void eng_set_gen_notes(engine_t *e, int track, int offset, const int32_t *notes, int n);
/* POLY: on/off, velocity, length, base rate, the 4 dividers and routes; a sequencer's 4 notes (-1 = muted). */
void eng_set_poly(engine_t *e, int track, int on, int vel, int len32, int pps, const int32_t div[4], const int32_t route[4]);
void eng_set_poly_notes(engine_t *e, int track, int seq, const int32_t notes[4]);
void eng_set_poly_vels(engine_t *e, int track, int seq, const int32_t vels[4]);
void eng_preview_poly(engine_t *e, int track, int seq, int k);
/* Drum mode: on/off and the accent amount; a lane: its note, velocity, length,
 * probability %, mute, shift (24ths of a step), Euclid (steps 0 = hand lane,
 * hits, rotation) and accented hits (a 64-bit mask); a hand hit (on = placed);
 * every hand hit cleared; one hit played now (hold a step + Play). */
void eng_set_drum(engine_t *e, int track, int on, int accent);
/* Drum: HUM 0..16 (live feel; see engine.c) and a lane's role for it. */
void eng_set_hum(engine_t *e, int track, int amount);
void eng_set_drum_role(engine_t *e, int track, int lane, int role);
/* A DRUM-type track's HUM role (its one drum). */
void eng_set_track_role(engine_t *e, int track, int role);   /* -1: a MEL track */
void eng_set_drum_choke(engine_t *e, int track, int lane, int group);
enum { ENG_PHR_OFF, ENG_PHR_RISE, ENG_PHR_FALL, ENG_PHR_ARCH, ENG_PHR_VALLEY, ENG_PHR_SINE, ENG_PHR_RANDOM, ENG_PHR_COUNT };
void eng_set_follow(engine_t *e, int track, int on, int harm, int mode);
void eng_set_follow_shape(engine_t *e, int track, int range, int centre, int phrase);
/* FOLLOW: PHRS's scale steps for a follower now; RNGE: note folded into its zone. */
int eng_follow_phrase(const engine_t *e, int track);
int eng_follow_range(const engine_t *e, int track, int note);
/* FOLLOW, VOICE mode: note moved to the nearest note of the chord now (else note). */
int eng_follow_voice(const engine_t *e, int track, int note);
void eng_set_chord_src(engine_t *e, int track);
#define ENG_CHORD_REST (-128)
void eng_set_chord_deg(engine_t *e, int step, int deg);
/* FOLLOW: the scale steps a follower's notes move now (0 if it isn't following). */
int eng_follow_degrees(const engine_t *e, int track);
/* A kit's drum `note` starts on track `ch`: the others in its choke group stop (note-offs). */
void eng_choke(engine_t *e, int ch, int note);
/* The track's accent amount (Drum accents, Euclid ACC): velocity added. */
void eng_set_accent(engine_t *e, int track, int accent);
void eng_set_drum_lane(engine_t *e, int track, int lane, int note, int vel, int len32, int prob, int mute,
                       int shift, int esteps, int ehits, int erot, const uint64_t *accent);
void eng_set_drum_hit(engine_t *e, int track, int lane, int index, int on, int vel, int len32, int nudge,
                      int cond, int prob, int ratchet, int rvel);
/* A lane's hits: every step not in `on` (ENG_MAX_STEPS bits) off; the rest
 * as they are (sent first with dh), so a lane resend never drops a hit. */
void eng_set_drum_lane_hits(engine_t *e, int track, int lane, const uint64_t *on);
/* Motion: values for `n` steps of a lane from `from` (ENG_MOT_NONE = none);
 * clear a lane (lane < 0: all of them); the CC knob k's CC; lanes the hand
 * holds (bits). */
/* Pass capture: snapshot track t's last whole pass for the UI (none yet:
 * the next one, when it ends); a CC sent on a track (logged). */
void eng_pass_snap(engine_t *e, int track);
void eng_pass_cc(engine_t *e, int track, int num, int ch, int val);
void eng_set_motion(engine_t *e, int track, int lane, int from, const int32_t *v, int n);
void eng_clear_motion(engine_t *e, int track, int lane);
void eng_set_motion_cc(engine_t *e, int track, int k, int num, int ch, int base);
void eng_motion_hold(engine_t *e, int track, int lanes);
void eng_drum_clear(engine_t *e, int track);
/* Euclid hits' own velocities, from step `offset` (0 = the lane's). */
void eng_set_drum_evel(engine_t *e, int track, int lane, int offset, const int32_t *vel, int n);
void eng_preview_drum(engine_t *e, int track, int lane, int index);
/* Arp: move the pads' (held / latched) arp by `deg` scale steps. */
void eng_set_arp_shift(engine_t *e, int track, int deg);
void eng_arp_toggle(engine_t *e, int track, int note, int vel);
void eng_arp_clear_live(engine_t *e, int track);
void eng_set_arp_live_vel(engine_t *e, int track, int vel);
/* EVOL on the arp's runs: amount 0..100, its variation's seed, DRIFT 0..100. */
void eng_set_arp_evol(engine_t *e, int track, int amount, int seed, int drift);
/* SHIZ on the arp's runs: amount 0..100, its seed. */
void eng_set_arp_shiz(engine_t *e, int track, int amount, int seed);
/* Euclid PLAY: 0 = PULSE, 1.. = arp pattern + 1. */
void eng_set_euc_play(engine_t *e, int track, int voice, int play, int range);   /* range: octaves 1..4 (orders only) */
/* Euclid SPICE: amount 0..100, its seed, FOCUS 0..100. */
void eng_set_euc_spice(engine_t *e, int track, int amount, int seed, int focus);
void eng_set_euc_voice(engine_t *e, int track, int voice, int hits, int steps, int rot,
                       int vel, int len32, int pps, uint64_t mute, const int32_t *notes, int n);
/* Live pads on an Arp track: what is held is arpeggiated (latched: kept). */
void eng_arp_press(engine_t *e, int track, int note, int vel);
void eng_arp_release(engine_t *e, int track, int note);
/* The key, for Arp distance: root 0-11, mask bit k = pitch class root+k. */
void eng_set_scale(engine_t *e, int root, int mask);

/* Pattern switching. Between eng_bank_edit(e, 1) and (e, 0) every track edit
 * goes to the waiting bank; eng_bank_clear resets one track there. Then
 * eng_pattern_switch swaps the bank's tracks in `mask` in: when = 0 at the end
 * of the longest of those tracks' loops, 1 at the next bar, 2 at the next 1/16
 * (keeping their place), 3 now (keeping it). 0 and 1 restart those tracks
 * from their loop start. Stopped (or counting in): now. Starting bank edits
 * cancels a waiting switch (its bank is being rewritten). mask 0 = cancel. */
void eng_bank_edit(engine_t *e, int on);
void eng_bank_clear(engine_t *e, int track);
void eng_pattern_switch(engine_t *e, int id, uint32_t mask, int when);

/* Performance. Fill: FILL steps play while on. Keyboard: semitones added to
 * every note the track's sequence plays (Notes, Chords, Arp, Euclid, Gen),
 * from the next note. Beat repeat: rate pulses > 0 = the notes the track last
 * started repeat every `rate` pulses from now (the first at once), its own
 * playing held back meanwhile (it keeps its place); 0 = stop. Only while the
 * transport plays. */
void eng_set_fill(engine_t *e, int on);
void eng_set_ktrans(engine_t *e, int track, int semis);
/* Session TRNS: every MEL track moved this many scale steps. */
void eng_set_gtrans(engine_t *e, int steps);
/* NoPerf: track t ignores the Session's song-wide changes (TRNS keyboard, EVOL+ ...). */
void eng_set_noperf(engine_t *e, int track, int on);
/* Beat repeats (STUTTER) at this % of their captured velocity, 1..100. */
void eng_set_repeat_vel(engine_t *e, int pct);
void eng_set_repeat(engine_t *e, int track, int rate);
/* Drum roll on a track: note every `rate` pulses at vel (rate 0 = stop). */
void eng_set_roll(engine_t *e, int track, int note, int vel, int rate);
/* The same for a chord (n notes, up to ENG_STEP_NOTES). */
void eng_set_roll_chord(engine_t *e, int track, const int *notes, int n, int vel, int rate);
void eng_roll_vel(engine_t *e, int track, int vel);
/* A track's LFO: on, shape, destination (LFO_VELO / LEN / TUNE), depth
 * -100..100, sync (1: rate = pulses a cycle; 0: ms), rate, retrigger, unipolar. The
 * value is read as each note starts. Its phase keeps running. */
void eng_set_lfo(engine_t *e, int track, int on, int shape, int dest, int depth, int sync, int rate, int retrig, int uni, int cc, int cc_ch, int cc_base);

/* Count-in: `bars` bars of clicks, then the steps start on the downbeat.
 * INTERNAL: the transport starts now, `bars` early. FOLLOW: armed; Move's
 * next Start runs the count-in on Move's own clock. bars 0 = cancel (INTERNAL
 * stops if still counting). */
void eng_count_in(engine_t *e, int bars);
/* Pulses of count-in still to go (0 = none). */
int32_t eng_counting(const engine_t *e);

/* Where the transport is now, in pulses with the fraction since the last one
 * (sample-accurate between pulses); -1 when stopped. For recording. */
#define ENG_STOPPED (-1.0e9)
/* A clock that never stops: the transport's pulses while playing, the free
 * clock's while stopped (both at the effective tempo). For Capture. */
double eng_clock_pulses(const engine_t *e);
double eng_now_pulses(const engine_t *e);   /* ENG_STOPPED when stopped; negative while counting in */
/* A recorded note's place on track t at pulse position p: the step (loop,
 * direction and rate applied) and the nudge in 24ths of a step. */
void eng_rec_place(const engine_t *e, int t, double p, int *step, int *nudge);

/* Would a step with this condition and probability play on pass `pass` of
 * `track`? Updates PRE (unless it is a PRE step itself). */
int  eng_cond_eval(engine_t *e, int track, int cond, int prob, int32_t pass);
void eng_set_length(engine_t *e, int track, int steps);
/* Loop: plays steps start .. start+length-1, then wraps to start. */
void eng_set_loop(engine_t *e, int track, int start, int length);
/* Strum: ms between a step's notes, lowest first (0 = together). */
/* A step's strum (ms between its notes); eng_set_step sets it back to 0. */
void eng_set_step_strum(engine_t *e, int track, int index, int ms);
/* Notes the sequencer is sounding on a channel, as a 128-bit mask (4 words). */
void eng_sounding(const engine_t *e, int ch, uint32_t mask[4]);
/* Play one step now, whatever the transport (step preview while stopped). */
void eng_preview(engine_t *e, int track, int index);
/* Session view, stopped: a track's sound heard (on = held; off = let go; 4 s at most). */
void eng_audition(engine_t *e, int track, int note, int vel, int on);
void eng_set_dir(engine_t *e, int track, int dir);
/* Swing, percent: 50 = straight, ~67 = triplet feel, 75 max. */
void eng_set_swing(engine_t *e, int pct);
/* Swing / GROOVE for a tick mode's note at track pulse tp on a grid of `unit` pulses: delay (samples), *dvel the velocity change. */
int32_t eng_tick_feel(const engine_t *e, const eng_track_t *tr, int32_t tp, int unit, int *dvel);
/* GROOVE: on / off, amount 0..100, length in 16ths (1..32); its table, 16 at a time from `from`. */
void eng_set_groove(engine_t *e, int on, int amount, int len, int mel);
void eng_set_groove_nud(engine_t *e, int from, const int32_t *v, int n);
void eng_set_groove_vel(engine_t *e, int from, const int32_t *v, int n);
/* Mutate phrasing (0 every pass plays the steps as sent, 1 A-B, 2 A-B-A-C) and
 * a step's B (v 0) / C (v 1) notes; eng_set_step clears them. */
void eng_set_mut_mode(engine_t *e, int mode);
void eng_set_step_variant(engine_t *e, int track, int index, int v, const int32_t *notes, int n);
/* Speed: pulses per step, 2..96 (6 = 1/16). */
void eng_set_speed(engine_t *e, int track, int pps);
void eng_set_mute(engine_t *e, int track, int muted);

/* Step a track is on (start + pos modulo its length), or -1 when stopped. */
int  eng_track_step(const engine_t *e, int track);
uint32_t eng_mute_mask(const engine_t *e);

/* INTERNAL transport (ignored in FOLLOW mode) */
void eng_play(engine_t *e, int on);

/* FOLLOW: Move's realtime bytes (0xF8 clock, 0xFA start, 0xFB continue, 0xFC stop) */
void eng_realtime(engine_t *e, uint8_t byte);

/* FOLLOW: join a transport that was already running (pulse from beat position). */
void eng_join(engine_t *e, int32_t pulse);

/* Once per render block. host_bpm: Move's tempo (used in FOLLOW mode). */
void eng_block(engine_t *e, int frames, float host_bpm);

/* Stop everything that is sounding (transport stop, panic, unload). */
void eng_release_all(engine_t *e);

float eng_effective_bpm(const engine_t *e);

#endif
