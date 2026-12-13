#include "engine.h"
#include <math.h>

#include <string.h>

#define CIN_REALTIME 0x0F

static int clampi(int v, int lo, int hi) { return v < lo ? lo : (v > hi ? hi : v); }

/* An accent you can hear (user, 2026-11-30): accented hits are `amount`
 * louder than the rest, always. Where there's no room above (a hit near 127),
 * the unaccented ones drop instead, so the gap stays the whole amount. */
static int accent_vel(int vel, int accented, int amount) {
    const int over = vel + amount - 127;
    if (accented) return clampi(vel + amount, 1, 127);
    return clampi(over > 0 ? vel - over : vel, 1, 127);
}


float eng_effective_bpm(const engine_t *e) {
    if (e->src == ENG_SRC_FOLLOW && e->clock_bpm > 0) return e->clock_bpm;   /* Move's clock, measured */
    if (e->src == ENG_SRC_FOLLOW && e->host_bpm > 20.0f && e->host_bpm < 400.0f) return e->host_bpm;
    return (float)e->bpm10 / 10.0f;
}

/* Following Move: Move's tempo (measured from its clock), so gates, the
 * free clock and timing between pulses match what Move plays. */
static double samples_per_pulse(const engine_t *e) {
    return (double)e->sample_rate * 60.0 / ((double)eng_effective_bpm(e) * ENG_PPQN);
}

static void send_realtime(engine_t *e, uint8_t byte) {
    /* Clock bytes are urgent: they jump ahead of queued note-ons. */
    mo_realtime(e->out, byte);
}

static void track_defaults(eng_track_t *tr, int t) {
    memset(tr, 0, sizeof(*tr));
    tr->channel = t;
    tr->length = 16;
    tr->pps = ENG_PULSES_16TH;
    tr->mel = 1;                          /* MEL until it's told it's a DRUM type (trole >= 0) */
    for (int i = 0; i < ENG_MAX_STEPS; i++) { tr->steps[i].vel = 100; tr->steps[i].len32 = 1; tr->steps[i].ratchet = 1; tr->steps[i].prob = 100; }
    eng_arp_t *a = &tr->arp;
    a->spd = ENG_PULSES_16TH; a->range = 1; a->steps = 1; a->gate = 50;
    /* HUM roles as on a GM-style kit (Move's kits mostly follow it; the UI sends its own) */
    static const uint8_t roles[ENG_DRUM_LANES] = { ENG_HUM_KICK, ENG_HUM_PERC, ENG_HUM_SNARE, ENG_HUM_SNARE, ENG_HUM_SNARE, ENG_HUM_TOM,
        ENG_HUM_HAT, ENG_HUM_TOM, ENG_HUM_HAT, ENG_HUM_TOM, ENG_HUM_HAT, ENG_HUM_TOM, ENG_HUM_TOM, ENG_HUM_CYMBAL, ENG_HUM_TOM, ENG_HUM_CYMBAL };
    for (int k = 0; k < ENG_DRUM_LANES; k++) {
        eng_lane_t *l = &tr->drum.lane[k];
        l->note = (int8_t)(36 + k); l->vel = 100; l->len32 = 2; l->prob = 100; l->role = roles[k];
    }
    for (int m = 0; m < ENG_MOT_LANES; m++) for (int i = 0; i < ENG_MAX_STEPS; i++) tr->mot[m][i] = ENG_MOT_NONE;
}

static void do_switch(engine_t *e, int32_t at);

/* The track an edit goes to: the playing one, or the waiting bank's. */
static eng_track_t *tgt(engine_t *e, int t) { return e->bank_edit ? &e->bank[t] : &e->tracks[t]; }

void eng_init(engine_t *e, midi_out_t *out, int sample_rate) {
    memset(e, 0, sizeof(*e));
    e->csrc = -1;                         /* FOLLOW: no chord source */
    memset(e->cdeg, (unsigned char)ENG_CHORD_REST, sizeof e->cdeg);
    e->out = out;
    e->sample_rate = sample_rate > 0 ? sample_rate : 44100;
    e->src = ENG_SRC_FOLLOW;
    e->bpm10 = 1200;
    e->swing = 50;
    e->rep_pct = 100;
    e->pulse = -1;
    e->pos = -1;
    e->rng = 0x9E3779B9u;
    for (int t = 0; t < ENG_TRACKS; t++) { track_defaults(&e->tracks[t], t); track_defaults(&e->bank[t], t); }
    e->sw_at = -1;
    e->sweep_in[0] = e->sweep_in[1] = -1;
    e->scale_mask = 0xAB5;                /* C major */
    for (int t = 0; t < ENG_TRACKS; t++) { lfo_init(&e->lfo[t], (uint32_t)t + 1u); e->last_tp[t] = -100; e->cur_tp[t] = -1; }
    for (int t = 0; t < ENG_TRACKS; t++) { e->pass_done[t] = -1; e->pass_from[t] = 0x7fffffff; e->pass_key[t] = -1; for (int b = 0; b < 3; b++) e->pass[t][b].pass = -1; }
    e->pass_arm = -1; e->snap.track = -1;
    for (int t = 0; t < ENG_TRACKS; t++) for (int k = 0; k < 8; k++) { e->mcc[t][k].num = (int8_t)(74 + k); e->mcc[t][k].ch = -1; e->mcc[t][k].base = -1; e->mgl[t][k].last = -1; }
}

/* ---- gates ---- */

static void gate_remove(engine_t *e, int ch, int note) {
    for (int i = 0; i < e->ngates; i++) {
        if (e->gates[i].ch == ch && e->gates[i].note == note) {
            e->gates[i] = e->gates[--e->ngates];
            return;
        }
    }
}

/* INF notes of channel ch: from step `step` (-1 = any step), or (outside >= 0)
 * those whose step is outside [step, step + outside): note-off now. */
static void inf_release(engine_t *e, int ch, int step, int outside) {
    for (int i = 0; i < e->ngates; ) {
        const eng_gate_t *g = &e->gates[i];
        const int s = g->step1 - 1;
        const int hit = g->step1 && g->ch == ch && (outside > 0 ? (s < step || s >= step + outside) : (step < 0 || s == step));
        if (hit) { mo_note_off(e->out, g->ch, g->note); e->gates[i] = e->gates[--e->ngates]; }
        else i++;
    }
}

static int drift_on(const engine_t *e, int t) { return e->lfo[t].on && (e->lfo[t].dest == LFO_WOBBLE || e->lfo[t].dest == LFO_DRIFT) && e->lfo[t].depth; }
/* Whole pulses track t has slid (its steps count from origin + this). */
static int32_t drift_pulses(const engine_t *e, int t) { return t >= 0 && t < ENG_TRACKS ? (int32_t)floor(e->drift[t]) : 0; }
/* Pulses since track tr's origin, after DRIFT: the position this pulse runs (on_pulse sets it). */
static int32_t track_tp(const engine_t *e, const eng_track_t *tr) {
    const int t = (int)(tr - e->tracks);
    if (t >= 0 && t < ENG_TRACKS) return e->cur_tp[t];
    return e->pulse - tr->origin;
}

/* DRIFT: the part of a pulse track t has slid, as a delay in samples (whole
 * pulses move the track itself); 0 for a position it passed (due now). */
static int32_t drift_delay(const engine_t *e, int t) {
    if (t < 0 || t >= ENG_TRACKS || !drift_on(e, t) || e->catchup[t]) return 0;
    return (int32_t)((e->drift[t] - floor(e->drift[t])) * samples_per_pulse(e));
}

/* ---- pass capture ---- */

static eng_pass_t *pass_buf(engine_t *e, int t, int32_t P) {
    eng_pass_t *b = &e->pass[t][((P % 3) + 3) % 3];
    if (b->pass != P || b->epoch != e->pass_epoch[t]) { b->pass = P; b->epoch = e->pass_epoch[t]; b->n = 0; b->ncc = 0; }
    return b;
}
/* The pass (and step) place u (1/24 pulses from the origin) belongs to: by its nearest step (early notes go with theirs). */
static int32_t pass_of(const eng_track_t *tr, int32_t u, int32_t *rel) {
    const int32_t su = tr->pps * ENG_PASS_U, len = tr->length > 0 ? tr->length : 1;
    const int32_t step = (u + su / 2) / su, P = step / len;
    *rel = u - P * len * su;
    return P;
}
static void pass_note(engine_t *e, int t, int note, int vel, int32_t len_samples) {
    if (!e->playing || e->pulse < 0 || t < 0 || t >= ENG_TRACKS) return;
    const eng_track_t *tr = &e->tracks[t];
    const int32_t u = e->cap_ct1 ? e->cap_ct1 - 1 : e->cur_tp[t] * ENG_PASS_U;
    if (u < 0) return;
    int32_t rel;
    const int32_t P = pass_of(tr, u, &rel);
    if (P < e->pass_from[t]) return;
    eng_pass_t *b = pass_buf(e, t, P);
    if (b->n >= ENG_PASS_NOTES) return;
    const double spp = samples_per_pulse(e);
    int32_t len = len_samples == ENG_GATE_INF ? -1 : (int32_t)(len_samples * ENG_PASS_U / (spp > 0 ? spp : 1));
    if (len > 32767) len = 32767;
    b->note[b->n++] = (eng_pass_note_t){ rel, (int16_t)len, (int8_t)note, (int8_t)vel };
}
void eng_pass_cc(engine_t *e, int t, int num, int ch, int val) {
    if (!e->playing || e->pulse < 0 || t < 0 || t >= ENG_TRACKS || e->cur_tp[t] < 0) return;
    const eng_track_t *tr = &e->tracks[t];
    int32_t rel;
    const int32_t P = pass_of(tr, e->cur_tp[t] * ENG_PASS_U, &rel);
    if (P < e->pass_from[t]) return;
    eng_pass_t *b = pass_buf(e, t, P);
    const int32_t su = tr->pps * ENG_PASS_U, st = (rel + su / 2) / su;
    for (int i = b->ncc - 1; i >= 0; i--) {               /* the step's last value: one per CC a step */
        eng_pass_cc_t *c = &b->cc[i];
        if ((c->u + su / 2) / su != st) break;
        if (c->num == num && c->ch == ch) { c->val = (int8_t)val; return; }
    }
    if (b->ncc < ENG_PASS_CCS) b->cc[b->ncc++] = (eng_pass_cc_t){ rel, (int8_t)num, (int8_t)ch, (int8_t)val, 0 };
}
static void pass_take(engine_t *e, int t) {
    const int32_t P = e->pass_done[t];
    const eng_pass_t *b = &e->pass[t][((P % 3) + 3) % 3];
    e->snap.id++;
    e->snap.track = t;
    e->snap.ok = P >= 0 && b->pass == P && b->epoch == e->pass_epoch[t];
    e->snap.plen = e->tracks[t].length * e->tracks[t].pps * ENG_PASS_U;
    e->snap.pps = e->tracks[t].pps;
    if (e->snap.ok) e->snap.p = *b; else { e->snap.p.n = 0; e->snap.p.ncc = 0; }
}
void eng_pass_snap(engine_t *e, int track) {
    if (track < 0 || track >= ENG_TRACKS) return;
    const int32_t P = e->pass_done[track];
    const eng_pass_t *b = &e->pass[track][((P % 3) + 3) % 3];
    if (P >= 0 && b->pass == P && b->epoch == e->pass_epoch[track]) { e->pass_arm = -1; pass_take(e, track); }
    else e->pass_arm = track;                             /* none yet: the next whole pass */
}
/* At each of track t's steps: a new run (start, loop, speed changed, or it
 * went back) starts counting from the next pass; a pass just ended is done. */
static void pass_step(engine_t *e, int t, const eng_track_t *tr, int32_t tp, int32_t pos) {
    const int32_t key = tr->start * 65536 + tr->length * 128 + tr->pps;
    const int32_t len = tr->length > 0 ? tr->length : 1;
    if (key != e->pass_key[t] || tp < e->pass_last_tp[t]) {
        e->pass_key[t] = key; e->pass_epoch[t]++; e->pass_done[t] = -1;
        e->pass_from[t] = pos / len + (pos % len ? 1 : 0);
    }
    e->pass_last_tp[t] = tp;
    if (pos % len == 0 && pos / len - 1 >= e->pass_from[t]) {
        e->pass_done[t] = pos / len - 1;
        if (e->pass_arm == t) { e->pass_arm = -1; pass_take(e, t); }
    }
}

static void play_note(engine_t *e, int ch, int note, int vel, int32_t len_samples) {
    if (ch >= 0 && ch < ENG_TRACKS && !e->no_drift) {
        const int32_t dd = drift_delay(e, ch), d = dd + e->feel_late;   /* (+ swing / GROOVE: the tick modes) */
        if (d > 0) {
            if (e->npending >= ENG_MAX_PENDING) { e->gate_overflows++; return; }
            const double spp = samples_per_pulse(e);
            const int32_t ct1 = e->cap_ct1 ? e->cap_ct1 : e->cur_tp[ch] >= 0 ? e->cur_tp[ch] * ENG_PASS_U + (int32_t)(dd * ENG_PASS_U / (spp > 0 ? spp : 1)) + 1 : 0;   /* (the feel left out) */
            e->pending[e->npending++] = (eng_pending_t){ (int8_t)ch, (int8_t)note, (int8_t)vel, 1, d + e->pend_elapsed, len_samples, (int16_t)e->cur_step1, ct1 };
            return;
        }
    }
    if (ch >= 0 && ch < ENG_TRACKS) {
        if (!e->repeating) {                  /* remember the track's last notes (beat repeat) */
            __typeof__(e->last[0]) *l = &e->last[ch];
            if (l->pulse != e->pulse) { l->pulse = e->pulse; l->n = 0; }
            int dup = 0;
            for (int k = 0; k < l->n; k++) if (l->notes[k] == note) dup = 1;
            if (!dup && l->n < ENG_STEP_NOTES) l->notes[l->n++] = (int8_t)note;
            l->vel = vel;
        }
        /* the track's LFO, read now (as the note starts) */
        const lfo_t *lf = &e->lfo[ch];
        const float lv = lfo_now(lf);
        const int kit = e->tracks[ch].drum.on;   /* a drum kit: each note is a drum, never moved */
        int deg = kit ? 0 : e->ktrans[ch] + (e->tracks[ch].mel && !e->noperf[ch] ? ((e->msong_on >> ch) & 1u ? e->msong[ch] : e->gtrans) : 0) + eng_follow_degrees(e, ch) + eng_follow_phrase(e, ch);   /* (+ Session TRNS: MEL tracks) */   /* the keyboard (Performance), FOLLOW (+ PHRS): in scale steps */
        if (lv != 0.0f) {
            if (lf->dest == LFO_VELO) vel = clampi(vel + (int)lroundf(lv * 64.0f), 1, 127);
            else if (lf->dest == LFO_LEN && len_samples != ENG_GATE_INF) { len_samples = (int32_t)(len_samples * powf(2.0f, lv * 2.0f)); if (len_samples < 1) len_samples = 1; }   /* x1/4 .. x4 */
            else if (lf->dest == LFO_TUNE && !kit) {                                   /* full depth: two octaves of the scale */
                int per_oct = 0;
                for (int k = 0; k < 12; k++) per_oct += (e->scale_mask >> k) & 1;
                deg += (int)lroundf(lv * 2.0f * (float)(per_oct ? per_oct : 12));
            }
        }
        if (!kit) note = eng_follow_voice(e, ch, note);  /* FOLLOW, VOICE: to the nearest chord note (HARM is in deg) */
        if (deg) note = scale_step(note, deg, e->root, e->scale_mask);
        if (!kit) note = eng_follow_range(e, ch, note);  /* FOLLOW, RNGE: back into its zone */
        if (note < 0 || note > 127) return;
    }
    eng_choke(e, ch, note);                   /* a kit: its choke group stops */
    const int step1 = len_samples == ENG_GATE_INF ? e->cur_step1 : 0;
    if (step1) {                              /* INF: still sounding from this step = it carries on */
        for (int i = 0; i < e->ngates; i++)
            if (e->gates[i].step1 == step1 && e->gates[i].ch == ch && e->gates[i].note == note) { e->gates[i].stale = 0; return; }
    }
    /* Retrigger: the old gate must not cut the new note short. */
    gate_remove(e, ch, note);
    if (e->ngates >= ENG_MAX_GATES) { e->gate_overflows++; return; }
    mo_note_on(e->out, ch, note, vel);
    /* Moono in Mono plays one note: a note still held from before ends right after this one starts (user
     * 2026-12-11), so a tie (an overlap) slides into it under Legato and never slides back when
     * this note ends first; without Legato it re-strikes as ever. (Not the pads played live.) */
    if (ch >= 0 && ch < 16 && (e->out->route[ch] & MO_ROUTE_SYNTH) && !((e->synth_multi >> ch) & 1u))   /* (Duo / Para: they overlap) */
        for (int i = 0; i < e->ngates; ) {
            if (e->gates[i].ch == ch && e->gates[i].note != note) { mo_note_off(e->out, ch, e->gates[i].note); e->gates[i] = e->gates[--e->ngates]; }
            else i++;
        }
    pass_note(e, ch, note, vel, len_samples);             /* (as it went out: every change in) */
    if (ch >= 0 && ch < ENG_TRACKS) e->played[ch][note >> 5] |= 1u << (note & 31);
    if (ch >= 0 && ch < 32) e->trig_mask |= 1u << ch;   /* channel = track */
    e->gates[e->ngates++] = (eng_gate_t){ (int8_t)ch, (int8_t)note, len_samples < 1 ? 1 : len_samples, (int16_t)step1, 0 };
}

static void age_gates(engine_t *e, int frames) {
    for (int i = 0; i < e->ngates; ) {
        eng_gate_t *g = &e->gates[i];
        if (g->step1) {                       /* INF: no count down; played again without this note: it stops */
            if (g->stale > 0 && (g->stale -= frames) <= 0) { mo_note_off(e->out, g->ch, g->note); *g = e->gates[--e->ngates]; }
            else i++;
            continue;
        }
        e->gates[i].remain -= frames;
        if (e->gates[i].remain <= 0) {
            mo_note_off(e->out, e->gates[i].ch, e->gates[i].note);
            e->gates[i] = e->gates[--e->ngates];
        } else {
            i++;
        }
    }
}

void eng_release_all(engine_t *e) {
    for (int i = 0; i < e->ngates; i++) mo_note_off(e->out, e->gates[i].ch, e->gates[i].note);
    e->ngates = 0;
    e->npending = 0;                      /* nudged notes not yet played never start */
}

static void release_channel(engine_t *e, int ch) {
    for (int i = 0; i < e->npending; ) {
        if (e->pending[i].ch == ch) e->pending[i] = e->pending[--e->npending];
        else i++;
    }
    for (int i = 0; i < e->ngates; ) {
        if (e->gates[i].ch == ch) {
            mo_note_off(e->out, ch, e->gates[i].note);
            e->gates[i] = e->gates[--e->ngates];
        } else {
            i++;
        }
    }
}

void eng_choke(engine_t *e, int ch, int note) {
    if (ch < 0 || ch >= ENG_TRACKS || !e->tracks[ch].drum.on) return;
    const eng_lane_t *ln = e->tracks[ch].drum.lane;
    int g = 0;
    for (int k = 0; k < ENG_DRUM_LANES; k++) if (ln[k].note == note) { g = ln[k].choke; break; }
    if (!g) return;
    for (int k = 0; k < ENG_DRUM_LANES; k++) {
        if (ln[k].choke != g || ln[k].note == note) continue;
        gate_remove(e, ch, ln[k].note);
        mo_note_off(e->out, ch, ln[k].note);
    }
}

/* ---- steps ---- */

/* ---- conditions ---- */

static uint32_t rng_next(engine_t *e) {
    uint32_t x = e->rng;                  /* xorshift32: cheap, no allocation */
    x ^= x << 13; x ^= x >> 17; x ^= x << 5;
    return e->rng = x;
}

int eng_cond_eval(engine_t *e, int track, int cond, int prob, int32_t pass) {
    eng_track_t *tr = &e->tracks[track];
    if (cond < 0 || cond >= ENG_COND_COUNT) cond = ENG_COND_ALWAYS;
    const int chance = prob >= 1 && prob < 100;
    int r;
    switch (cond) {
    case ENG_COND_ALWAYS: r = 1; break;
    case ENG_COND_FILL:   r = e->fill; break;
    case ENG_COND_NFILL:  r = !e->fill; break;
    case ENG_COND_PRE:    r = tr->pre; break;
    case ENG_COND_NPRE:   r = !tr->pre; break;
    case ENG_COND_FIRST:  r = pass == 0; break;
    case ENG_COND_NFIRST: r = pass != 0; break;
    default: {
        int k = cond - ENG_COND_AB, b = 2;
        while (k >= b) { k -= b; b++; }   /* (b, a = k + 1) */
        r = (pass % b) == k;
    }
    }
    if (r && chance) r = (int)(rng_next(e) % 100u) < prob;
    /* PRE remembers conditional steps: not plain ones, not PRE steps themselves. */
    if (cond != ENG_COND_PRE && cond != ENG_COND_NPRE && (cond != ENG_COND_ALWAYS || chance)) tr->pre = r;
    return r;
}

/* Queue a step's notes to start `delay` samples from now (0 = now): its
 * ratchets are spread evenly across the note's length (a note a step long or
 * shorter: across the step), each no longer than its slot. */
static void schedule_step(engine_t *e, const eng_track_t *tr, const eng_step_t *s,
                          double step_samples, int32_t delay, int idx) {
    const int inf = s->len32 == ENG_LEN_INF;
    if (inf && idx < 0) { eng_step_t one = *s; one.len32 = 32; schedule_step(e, tr, &one, step_samples, delay, -1); return; }   /* heard alone (preview): a bar */
    int hits = s->ratchet < 1 || inf ? 1 : s->ratchet;   /* INF: no ratchets */
    int32_t len = inf ? ENG_GATE_INF : (int32_t)(samples_per_pulse(e) * ENG_PULSES_32ND * s->len32);   /* absolute */
    double span = inf ? step_samples : len > step_samples ? (double)len : step_samples;
    double slot = span / hits;                            /* the hits divide the note */
    if (hits > 1 && len > (int32_t)slot) len = (int32_t)slot;
    int32_t strum = (int32_t)s->strum_ms * e->sample_rate / 1000;   /* the step's own strum */
    const int32_t dd = drift_delay(e, tr->channel);                  /* DRIFT: in now (the pass knows it) */
    if (inf) {                                /* its notes still sounding: they wait to be played again (or stop) */
        const int32_t wait = (delay > 0 ? delay : 0) + dd + s->count * strum + e->sample_rate / 50;
        for (int i = 0; i < e->ngates; i++)
            if (e->gates[i].step1 == idx + 1 && e->gates[i].ch == tr->channel) e->gates[i].stale = wait;
    }
    const double spp = samples_per_pulse(e);
    const int32_t tp = track_tp(e, tr);
    for (int h = 0; h < hits; h++) {
        for (int k = 0; k < s->count; k++) {
            int32_t d = delay + (int32_t)(h * slot) + k * strum;
            if (e->npending >= ENG_MAX_PENDING) { e->gate_overflows++; return; }
            const int32_t d0 = delay + k * strum;            /* (every hit of a ratchet logged at its first's place: one step) */
            const int32_t ct1 = tp >= 0 ? tp * ENG_PASS_U + (int32_t)(((d0 < 0 ? 0 : d0) - e->sched_feel + dd) * ENG_PASS_U / (spp > 0 ? spp : 1)) + 1 : 0;
            e->pending[e->npending++] = (eng_pending_t){
                (int8_t)tr->channel, s->notes[k], (int8_t)eng_ratchet_vel(s->vel, hits, h, s->rvel), 1, (d < 0 ? 0 : d) + dd, len, (int16_t)(inf ? idx + 1 : 0), ct1 > 0 ? ct1 : 1 };
        }
    }
}

int eng_ratchet_vel(int vel, int hits, int h, int curve) {
    if (hits <= 1 || curve == 0) return vel;
    int c = curve < 0 ? -curve : curve;
    int from_loud = curve > 0 ? (hits - 1 - h) : h;      /* hits away from the loudest */
    int v = vel - vel * c * from_loud / (100 * (hits - 1));
    return v < 1 ? 1 : v;
}

/* Should the step at absolute step position `at` of track t play? */
int eng_dir_index(int dir, int32_t p, int len) {
    if (len <= 1 || p < 0) return 0;
    int32_t q;
    switch (dir) {
    case ENG_DIR_REV:  return len - 1 - (int)(p % len);
    case ENG_DIR_PING: q = p % (2 * len - 2); return (int)(q < len ? q : 2 * len - 2 - q);
    case ENG_DIR_PONG: q = p % (2 * len - 2); return len - 1 - (int)(q < len ? q : 2 * len - 2 - q);
    default:           return (int)(p % len);
    }
}

/* Track step position: steps of the track's own speed since the start. */
static int32_t track_pos(const engine_t *e, const eng_track_t *tr) {
    if (e->pulse < 0) return -1;
    const int32_t tp = track_tp(e, tr);
    return tp < 0 ? -1 : tp / tr->pps;
}

static int step_plays(engine_t *e, int t, const eng_step_t *s, int32_t at) {
    if (!s->count) return 0;
    return eng_cond_eval(e, t, s->cond, s->prob, at / e->tracks[t].length);
}

/*
 * At each step boundary: this step's on-time and late notes (nudge >= 0)
 * are queued with their delay, and the NEXT step's early notes (nudge < 0)
 * are queued to start before that boundary. On the first step after a start
 * there was no earlier boundary, so its early notes play on time.
 */
/* On every pulse, each track whose step boundary this is fires its step. */
/* ---- Euclid ---- */

/* Each voice steps at its own rate; where both hit on the same pulse, the
 * boolean decides which play. */
static int hum_hit(int h, int role, uint32_t seed, int32_t p, int acc, eng_step_t *s, int *flam);
static uint32_t hum_hash(uint32_t a, uint32_t b, uint32_t c);

/* How strong pulse p is in the bar: 1 downbeat, 0.75 a beat, 0.45 an 8th, 0.2 the rest. */
static float euc_metric(int32_t p) { return p % 96 == 0 ? 1.0f : p % 24 == 0 ? 0.75f : p % 12 == 0 ? 0.45f : 0.2f; }
static float stage01(float a, float lo) { const float v = (a - lo) / 0.25f; return v < 0 ? 0 : v > 1 ? 1 : v; }

/* Euclid SPICE (user 2026-12-03): spice.mjs's stages on a voice. FEEL
 * accents by the beat; ORNAMENTS a flam / drag into a strong beat;
 * SYNCOPATION a quiet ghost in a gap just after a hit; FILLS rolls rising
 * over the loop's last quarter, the odd weak hit dropped. FOCUS: towards the
 * loop's end. The same dice each pass (by place in the loop).
 * hit: s is the hit (changed in place; -> 0 = drop it). Gap: -> 1 = play s. */
static int euc_spice(const eng_track_t *tr, int t, int k, int32_t tp, int hit, eng_step_t *s) {
    const float amt = tr->euc.spice / 100.0f;
    const int pps = tr->euc.v[k].pps > 0 ? tr->euc.v[k].pps : ENG_PULSES_16TH;
    const int n = tr->euc.v[k].steps > 0 ? tr->euc.v[k].steps : 16;
    const int i = (int)((tp / pps) % n);
    const uint64_t pat = tr->euc.v[k].pattern & ~tr->euc.v[k].mute;
    const int prev = (int)((pat >> ((i + n - 1) % n)) & 1);
    const float strong = euc_metric(tp), next = euc_metric(tp + pps);
    const float focus = tr->euc.sfocus / 100.0f, tt = (float)(i + 1) / (float)n;
    const float where = (1.0f - focus) + focus * tt * tt * tt;
    float r[6];
    for (int j = 0; j < 6; j++) r[j] = (float)(hum_hash((uint32_t)tr->euc.sseed, (uint32_t)(t * 2 + k) * 131u + (uint32_t)i, (uint32_t)j + 11u) % 1000u) / 1000.0f;
    const float feel = stage01(amt, 0), orn = stage01(amt, 0.25f), syn = stage01(amt, 0.5f), fill = stage01(amt, 0.75f);
    const int zone = n / 4 > 2 ? n / 4 : 2;
    const float z = i >= n - zone ? (float)(i - (n - zone) + 1) / (float)zone : 0.0f;
    if (!hit) {
        if (!prev) return 0;
        if (fill > 0 && z > 0 && r[4] < fill * 0.6f * z) {        /* FILLS: a roll in the gap */
            s->vel = (uint8_t)clampi((int)(45 + z * 50), 1, 127); s->ratchet = (uint8_t)clampi(2 + (int)lroundf(fill * 2), 2, ENG_RATCHET_MAX); s->rvel = 80;
            return 1;
        }
        if (syn > 0 && r[2] < syn * 0.35f * where) {              /* SYNCOPATION: a ghost */
            s->vel = (uint8_t)clampi((int)(28 + r[3] * 16), 1, 127);
            return 1;
        }
        return 0;
    }
    float v = (float)s->vel + feel * (strong >= 0.75f ? 18.0f : strong >= 0.45f ? 0.0f : -22.0f);   /* FEEL */
    s->vel = (uint8_t)clampi((int)lroundf(v), 1, 127);
    if (s->len32 == ENG_LEN_INF) return 1;
    if (strong < 0.5f && next >= 0.75f && r[0] < orn * 0.7f * where) { s->ratchet = r[1] < orn * 0.5f ? 3 : 2; s->rvel = 60; }   /* ORNAMENTS */
    if (fill > 0 && z > 0 && r[4] < fill * (0.4f + 0.5f * z)) {   /* FILLS */
        s->ratchet = (uint8_t)clampi(2 + (int)(r[5] * 3), 2, ENG_RATCHET_MAX); s->rvel = 80;
        s->vel = (uint8_t)clampi(s->vel + (int)lroundf(z * 20), 1, 127);
    }
    if (fill > 0 && strong <= 0.2f && s->ratchet <= 1 && r[5] < fill * 0.2f * where) return 0;   /* a weak hit dropped */
    return 1;
}

static void euc_tick(engine_t *e) {
    const double spp = samples_per_pulse(e);
    for (int t = 0; t < ENG_TRACKS; t++) {
        eng_track_t *tr = &e->tracks[t];
        if (!tr->euc.on || tr->muted || e->rep[t].rate) continue;
        int hit[2] = { 0, 0 }, tick[2] = { 0, 0 };
        const int32_t tp = track_tp(e, tr);
        for (int k = 0; k < 2; k++) {
            const int pps = tr->euc.v[k].pps > 0 ? tr->euc.v[k].pps : ENG_PULSES_16TH;
            const int steps = tr->euc.v[k].steps > 0 ? tr->euc.v[k].steps : 16;
            if (tp < 0 || tp % pps) continue;
            tick[k] = 1;
            const int i = (int)((tp / pps) % steps);
            if (tp == 0) tr->euc.v[k].pos = 0;              /* PLAY's place: from the start (Play), then free */
            hit[k] = ((tr->euc.v[k].pattern & ~tr->euc.v[k].mute) >> i) & 1;
        }
        const int c = euc_combine(tr->euc.op, hit[0], hit[1]);
        const int acc = tr->euc.op == EUC_ACC && hit[0] && hit[1] ? tr->accent : 0;   /* ACC: B's hits accent A's */
        for (int k = 0; k < 2; k++) {
            const int pps = tr->euc.v[k].pps > 0 ? tr->euc.v[k].pps : ENG_PULSES_16TH;
            const int spiced = tr->euc.spice && !(tr->euc.op == EUC_ACC && k == 1);   /* (ACC: B only accents) */
            eng_step_t st; memset(&st, 0, sizeof st);
            st.len32 = (uint8_t)clampi(tr->euc.v[k].len32 > 0 ? tr->euc.v[k].len32 : 1, 1, 255); st.prob = 100; st.ratchet = 1;
            if (!(c & (1 << k))) {                         /* not playing: SPICE may put something in the gap */
                if (!spiced || !tick[k] || tr->euc.v[k].n <= 0) continue;
                st.notes[0] = tr->euc.v[k].last >= 0 && tr->euc.v[k].last ? tr->euc.v[k].last : tr->euc.v[k].notes[0];
                st.count = 1; st.len32 = 1; st.vel = (uint8_t)tr->euc.v[k].vel;
                if (euc_spice(tr, t, k, tp, 0, &st)) schedule_step(e, tr, &st, spp * pps, eng_tick_feel(e, tr, tp, pps, NULL), -1);
                continue;
            }
            const int32_t gate = (int32_t)(spp * ENG_PULSES_32ND * (tr->euc.v[k].len32 > 0 ? tr->euc.v[k].len32 : 1));
            int vel = tr->euc.op == EUC_ACC && k == 0 ? accent_vel(tr->euc.v[0].vel, acc > 0, tr->accent) : tr->euc.v[k].vel;
            if (tr->hum) {                                 /* a DRUM-type track's HUM: its feel in the velocity */
                eng_step_t hs; int fl; memset(&hs, 0, sizeof hs); hs.vel = (uint8_t)vel; hs.count = 1;
                hum_hit(tr->hum, tr->trole, (uint32_t)(t * 16 + 1 + k), tp / pps, acc > 0 && k == 0, &hs, &fl);
                vel = hs.vel;
            }
            st.vel = (uint8_t)clampi(vel, 1, 127);
            if (tr->euc.v[k].play > 0 && tr->euc.v[k].n > 0) {   /* PLAY: one note a hit, in the pattern's order */
                const int note = arp_note(tr->euc.v[k].notes, tr->euc.v[k].n, tr->euc.v[k].play - 1, tr->euc.v[k].range > 0 ? tr->euc.v[k].range : 1, tr->euc.v[k].pos++, &tr->euc.v[k].rng);
                if (note >= 0) st.notes[st.count++] = (int8_t)note;
            } else {
                for (int j = 0; j < tr->euc.v[k].n && j < ENG_STEP_NOTES; j++) st.notes[st.count++] = tr->euc.v[k].notes[j];
            }
            if (!st.count) continue;
            tr->euc.v[k].last = st.notes[st.count - 1];
            if (spiced && !euc_spice(tr, t, k, tp, 1, &st)) continue;   /* SPICE: a weak hit dropped */
            int dv;
            const int32_t late = eng_tick_feel(e, tr, tp, pps, &dv);   /* swing / GROOVE */
            st.vel = (uint8_t)clampi(st.vel + dv, 1, 127);
            if (st.ratchet > 1) { schedule_step(e, tr, &st, spp * pps, late, -1); continue; }   /* a flam / roll */
            e->feel_late = late;
            for (int j = 0; j < st.count; j++) play_note(e, tr->channel, st.notes[j], st.vel, gate < 1 ? 1 : gate);
            e->feel_late = 0;
        }
    }
}

/* ---- Gen: a line looping at its own rate ---- */

/* POLY: each base tick, the sequencers whose rhythms fire play their step and
 * move on. Muted / beat repeat: they still move (they keep their place). */
static void poly_tick(engine_t *e) {
    const double spp = samples_per_pulse(e);
    for (int t = 0; t < ENG_TRACKS; t++) {
        eng_track_t *tr = &e->tracks[t];
        if (!tr->poly.on) continue;
        const int pps = tr->poly.pps > 0 ? tr->poly.pps : ENG_PULSES_16TH;
        const int32_t tp = track_tp(e, tr);
        if (tp < 0 || tp % pps) continue;
        const long tick = tp / pps;
        if (tick == 0) tr->poly.pos[0] = tr->poly.pos[1] = 0;
        const int bits = poly_fires(tr->poly.div, tr->poly.route, tick);
        for (int s = 0; s < 2; s++) {
            if (!(bits & (1 << s))) continue;
            const int k = (int)(tr->poly.pos[s] % POLY_STEPS);
            tr->poly.pos[s]++;
            const int note = tr->poly.notes[s][k];
            if (note < 0 || tr->muted || e->rep[t].rate) continue;
            const int32_t gate = (int32_t)(spp * ENG_PULSES_32ND * (tr->poly.len32 > 0 ? tr->poly.len32 : 1));
            int dv;
            e->feel_late = eng_tick_feel(e, tr, tp, pps, &dv);   /* swing / GROOVE */
            play_note(e, tr->channel, note, clampi((tr->poly.vel_of[s][k] ? tr->poly.vel_of[s][k] : tr->poly.vel) + dv, 1, 127), gate < 1 ? 1 : gate);
            e->feel_late = 0;
        }
    }
}

/* Swing's delay for a step: none while a GROOVE plays (it is the timing). */
static int32_t swing_late(const engine_t *e, int32_t pos, double step_samples) {
    if (e->groove.on || !(pos & 1)) return 0;
    return (int32_t)(step_samples * (2.0 * e->swing / 100.0 - 1.0));
}

/* Swing / GROOVE for the modes that play on their own ticks (Arp, Euclid,
 * Gen, GEARS; user 2026-12-05): a note at track pulse tp on a grid of `unit`
 * pulses. Swing: every second tick late, as steps are. GROOVE (on this track:
 * DRUMS only leaves MEL tracks straight): its 16th's timing and velocity,
 * scaled by the amount and the track's ROLE as steps are. An early GROOVE
 * offset plays on time (these modes don't look ahead). Returns the delay in
 * samples; *dvel (may be NULL) gets the velocity change. */
int32_t eng_tick_feel(const engine_t *e, const eng_track_t *tr, int32_t tp, int unit, int *dvel) {
    if (dvel) *dvel = 0;
    if (tp < 0 || unit <= 0) return 0;
    const double spp = samples_per_pulse(e);
    if (!e->groove.on) return tp % unit ? 0 : swing_late(e, tp / unit, spp * unit);
    if (!(e->groove.mel || !tr->mel) || e->groove.len <= 0 || tp % ENG_PULSES_16TH) return 0;
    const int role = tr->trole;
    const int sc = e->groove.amount * (role == ENG_HUM_ROLE_TIGHT ? 0 : role == ENG_HUM_KICK ? 50 : role == ENG_HUM_SNARE ? 75 : 100);
    if (!sc) return 0;
    const int i = (int)((tp / ENG_PULSES_16TH) % e->groove.len);
    if (dvel) *dvel = e->groove.vel[i] * sc / 10000;
    const double late = (double)e->groove.nud[i] * sc / 10000.0 * spp * ENG_PULSES_16TH / 24.0;
    return late > 0 ? (int32_t)late : 0;
}

static void gen_tick(engine_t *e) {
    const double spp = samples_per_pulse(e);
    for (int t = 0; t < ENG_TRACKS; t++) {
        eng_track_t *tr = &e->tracks[t];
        if (!tr->gen.on || tr->muted || tr->gen.steps <= 0 || e->rep[t].rate) continue;
        const int pps = tr->gen.pps > 0 ? tr->gen.pps : ENG_PULSES_16TH;
        const int32_t tp = track_tp(e, tr);
        if (tp < 0 || tp % pps) continue;
        const int i = (int)((tp / pps) % tr->gen.steps);
        const int note = tr->gen.notes[i];
        if (note < 0 || ((tr->gen.mute >> i) & 1)) continue;
        const int32_t gate = (int32_t)(spp * ENG_PULSES_32ND * (tr->gen.len32 > 0 ? tr->gen.len32 : 1));
        int dv;
        e->feel_late = eng_tick_feel(e, tr, tp, pps, &dv);   /* swing / GROOVE, as the steps */
        play_note(e, tr->channel, note, clampi(tr->gen.vel + dv, 1, 127), gate < 1 ? 1 : gate);
        e->feel_late = 0;
    }
}

void eng_set_gen(engine_t *e, int track, int on, int vel, int len32, int pps, int steps, uint64_t mute) {
    if (track < 0 || track >= ENG_TRACKS) return;
    eng_track_t *tr = tgt(e, track);
    if (tr->gen.on && !on && !e->bank_edit) release_channel(e, tr->channel);
    tr->gen.on = on ? 1 : 0;
    tr->gen.vel = clampi(vel, 1, 127);
    tr->gen.len32 = clampi(len32, 1, 128);
    tr->gen.pps = clampi(pps, 1, 96);
    tr->gen.mute = mute;
    tr->gen.steps = clampi(steps, 0, 64);
}

void eng_set_gen_notes(engine_t *e, int track, int offset, const int32_t *notes, int n) {
    if (track < 0 || track >= ENG_TRACKS) return;
    eng_track_t *tr = tgt(e, track);
    for (int k = 0; k < n; k++) {
        const int i = offset + k;
        if (i < 0 || i >= 64) continue;
        tr->gen.notes[i] = (int8_t)(notes[k] >= 0 && notes[k] <= 127 ? notes[k] : -1);
    }
}

void eng_set_poly(engine_t *e, int track, int on, int vel, int len32, int pps, const int32_t div[4], const int32_t route[4]) {
    if (track < 0 || track >= ENG_TRACKS) return;
    eng_track_t *tr = tgt(e, track);
    if (tr->poly.on && !on && !e->bank_edit) release_channel(e, tr->channel);
    tr->poly.on = on ? 1 : 0;
    tr->poly.vel = clampi(vel, 1, 127);
    tr->poly.len32 = clampi(len32, 1, 128);
    tr->poly.pps = clampi(pps, 1, 96);
    for (int k = 0; k < 4; k++) { tr->poly.div[k] = clampi(div[k], 1, POLY_DIV_MAX); tr->poly.route[k] = clampi(route[k], 0, 3); }
}

void eng_set_poly_notes(engine_t *e, int track, int seq, const int32_t notes[4]) {
    if (track < 0 || track >= ENG_TRACKS || seq < 0 || seq > 1) return;
    eng_track_t *tr = tgt(e, track);
    for (int k = 0; k < 4; k++) tr->poly.notes[seq][k] = (int8_t)(notes[k] >= 0 && notes[k] <= 127 ? notes[k] : -1);
}

void eng_set_poly_vels(engine_t *e, int track, int seq, const int32_t vels[4]) {
    if (track < 0 || track >= ENG_TRACKS || seq < 0 || seq > 1) return;
    eng_track_t *tr = tgt(e, track);
    for (int k = 0; k < 4; k++) tr->poly.vel_of[seq][k] = (uint8_t)clampi(vels[k], 0, 127);
}

void eng_set_euc(engine_t *e, int track, int on, int op) {
    if (track < 0 || track >= ENG_TRACKS) return;
    eng_track_t *tr = tgt(e, track);
    if (tr->euc.on && !on && !e->bank_edit) release_channel(e, tr->channel);
    tr->euc.on = on ? 1 : 0;
    tr->euc.op = clampi(op, 0, EUC_BOOLS - 1);
}

void eng_set_euc_spice(engine_t *e, int track, int amount, int seed, int focus) {
    if (track < 0 || track >= ENG_TRACKS) return;
    eng_track_t *tr = tgt(e, track);
    tr->euc.spice = clampi(amount, 0, 100); tr->euc.sseed = seed; tr->euc.sfocus = clampi(focus, 0, 100);
}

void eng_set_euc_play(engine_t *e, int track, int voice, int play, int range) {
    if (track < 0 || track >= ENG_TRACKS || voice < 0 || voice > 1) return;
    tgt(e, track)->euc.v[voice].play = clampi(play, 0, ARP_PATTERNS);
    tgt(e, track)->euc.v[voice].range = clampi(range, 1, ARP_MAX_RANGE);
}

void eng_set_euc_voice(engine_t *e, int track, int voice, int hits, int steps, int rot,
                       int vel, int len32, int pps, uint64_t mute, const int32_t *notes, int n) {
    if (track < 0 || track >= ENG_TRACKS || voice < 0 || voice > 1) return;
    __typeof__(e->tracks[0].euc.v[0]) *v = &tgt(e, track)->euc.v[voice];
    v->steps = clampi(steps, 1, EUC_MAX_STEPS);
    v->pattern = euc_pattern(hits, v->steps, rot);
    v->n = 0;
    for (int j = 0; j < n && v->n < 8; j++) if (notes[j] >= 0 && notes[j] <= 127) v->notes[v->n++] = (int8_t)notes[j];
    v->vel = clampi(vel, 1, 127);
    v->len32 = clampi(len32, 1, 128);
    v->pps = clampi(pps, 1, 96);
    v->mute = mute;
}

/* ---- arp ---- */

/* An Arp track's step starts a run: its chord arpeggiated for its length. */
static void start_step_run(engine_t *e, eng_track_t *tr, const eng_step_t *s) {
    eng_arp_run_t *r = &tr->arp.step;
    r->n = 0;
    for (int k = 0; k < s->count && k < ARP_MAX_NOTES; k++) r->notes[r->n++] = s->notes[k];
    if (!r->n) { r->active = 0; return; }
    r->active = 1;
    r->start = e->apulse;
    r->len = (s->len32 == ENG_LEN_INF ? ENG_LEN_MAX : s->len32) * ENG_PULSES_32ND;
    r->vel = s->vel;
    r->ptrn = s->aptn ? s->aptn - 1 : tr->arp.ptrn;
    r->range = s->arng ? s->arng : tr->arp.range;
    r->rng = e->rng ^ (uint32_t)(e->apulse * 2654435761u);
}

static void arp_emit(engine_t *e, eng_track_t *tr, eng_arp_run_t *r, int32_t j, int32_t late, int dvel) {
    const eng_arp_t *a = &tr->arp;
    int note = arp_note_dist(r->notes, r->n, r->ptrn, r->range, a->dist, a->steps,
                             e->root, e->scale_mask, j, &r->rng);
    /* a round: one pass of the pattern (and its Steps); its place k, and rounds since the clock began (step runs: across steps) */
    const int m = (r->n > ARP_MAX_NOTES ? ARP_MAX_NOTES : r->n) * (r->range < 1 ? 1 : r->range);
    const int32_t period = (m > 0 ? arp_cycle_len(r->ptrn, m) : 1) * (a->dist && a->steps > 1 ? a->steps : 1);
    const int32_t per = period > 0 ? period : 1, k = j % per;
    const int spd = a->spd < 1 ? 1 : a->spd;
    const int32_t round = (r->start / spd + j) / per;
    if (note >= 0 && a->evo)                                       /* EVOL: notes inside the run; DRIFT: new dice, a few places a round */
        note = arp_evolve(note, r->notes, r->n, k, a->evo, arp_drift_seed((uint32_t)a->evo_seed, k, round, a->evo_drift), e->root, e->scale_mask);
    if (note >= 0 && r == &tr->arp.live && a->live_shift)          /* TUNE on the latched arp */
        note = scale_step(note, a->live_shift, e->root, e->scale_mask);
    if (note < 0) return;
    arp_shiz_t sh;
    arp_shiz(a->shiz, (uint32_t)a->shiz_seed, k, per, round, r->vel, &sh);   /* SHIZ: accents, ghosts, rests, ratchets, fills; new each round */
    if (sh.skip) return;
    if (sh.oct && note + 12 * sh.oct >= 0 && note + 12 * sh.oct <= 127) note += 12 * sh.oct;
    sh.vel = clampi(sh.vel + dvel, 1, 127);                        /* GROOVE's accent */
    const double slot = samples_per_pulse(e) * a->spd;
    int32_t gate = (int32_t)(slot * a->gate / 100.0 / sh.hits);
    if (gate < 1) gate = 1;
    e->feel_late = late;                                           /* swing / GROOVE */
    play_note(e, tr->channel, note, sh.vel, gate);
    e->feel_late = 0;
    for (int h = 1; h < sh.hits; h++) {                            /* a ratchet: the rest of the slot's hits, a little softer */
        if (e->npending >= ENG_MAX_PENDING) { e->gate_overflows++; return; }
        const int v = sh.vel * (100 - 12 * h) / 100;
        const int t = (int)(tr - e->tracks);
        const int32_t ct1 = t >= 0 && t < ENG_TRACKS && e->cur_tp[t] >= 0 ? e->cur_tp[t] * ENG_PASS_U + (int32_t)(drift_delay(e, tr->channel) * ENG_PASS_U / samples_per_pulse(e)) + 1 : 0;   /* (at the first hit's place) */
        e->pending[e->npending++] = (eng_pending_t){ (int8_t)tr->channel, (int8_t)note, (int8_t)(v < 1 ? 1 : v), 1,
            (int32_t)(slot * h / sh.hits) + late + drift_delay(e, tr->channel), gate, 0, ct1 };
    }
}

/* One arp clock pulse: runs whose next note is due play it. Step runs only
 * while the transport plays; live (pad) runs always. */
static void arp_tick(engine_t *e, int transport) {
    for (int t = 0; t < ENG_TRACKS; t++) {
        eng_track_t *tr = &e->tracks[t];
        eng_arp_t *a = &tr->arp;
        if (!a->on || tr->muted || e->rep[t].rate) continue;
        const int spd = a->spd < 1 ? 1 : a->spd;
        eng_arp_run_t *runs[2] = { transport ? &a->step : NULL, &a->live };
        for (int k = 0; k < 2; k++) {
            eng_arp_run_t *r = runs[k];
            if (!r || !r->active) continue;
            int32_t p = e->apulse - r->start;
            if (r->len >= 0 && p >= r->len) { r->active = 0; continue; }
            if (p >= 0 && p % spd == 0) {
                /* Shift + pad edits land at the start of a round, which starts afresh */
                if (r->pend_set) {
                    const int m = (r->n > ARP_MAX_NOTES ? ARP_MAX_NOTES : r->n) * (r->range < 1 ? 1 : r->range);
                    const int cyc = m > 0 ? arp_cycle_len(r->ptrn, m) : 1;
                    if (r->n == 0 || (p / spd) % (cyc > 0 ? cyc : 1) == 0) {
                        memcpy(r->notes, r->pend, sizeof r->notes);
                        r->n = r->pend_n; r->pend_set = 0;
                        if (r->n == 0) { r->active = 0; continue; }
                        r->start = e->apulse; p = 0;
                    }
                }
                int dv = 0;                                   /* swing / GROOVE (transport running): by the track's place */
                const int32_t late = transport ? eng_tick_feel(e, tr, track_tp(e, tr), spd, &dv) : 0;
                arp_emit(e, tr, r, p / spd, late, dv);
            }
        }
    }
}

/* Mutate phrasing: which notes step s plays on this pass of the loop (A = its
 * own; B / C = its variants, when the UI sent them). */
static const eng_step_t *phrase_step(const engine_t *e, const eng_track_t *tr, const eng_step_t *s,
                                     int32_t pos, eng_step_t *tmp) {
    if (!e->mut_mode || pos < 0 || tr->length <= 0) return s;
    const int32_t pass = pos / tr->length;
    int v = -1;
    if (e->mut_mode == 1) v = (pass & 1) ? 0 : -1;                 /* A B A B */
    else { const int q = (int)(pass & 3); v = q == 1 ? 0 : q == 3 ? 1 : -1; }   /* A B A C */
    if (v < 0 || !s->vcount[v]) return s;
    *tmp = *s;
    tmp->count = s->vcount[v];
    memcpy(tmp->notes, s->vnotes[v], sizeof tmp->notes);
    return tmp;
}

/* ---- Drum mode ---- */

/* ---- HUM: a drummer's feel, live (Performance knob 7 on a Drum track) ----
 * Deterministic from the position (so the "now" and "next step" passes agree,
 * and every pass through the loop comes out a little different). By stage:
 * 1-5 velocity shaping (downbeats strong, offbeats and 16ths softer, hats
 * strong-weak hand to hand, small jitter); 6-10 + timing that drifts smoothly
 * over a few hits (snare dragging a touch); 11-16 + the odd flam and ghost
 * note. Accented hits keep their place and weight; downbeats stay tight. The
 * lane's ROLE sets how much of each it takes (Tight: none). */
typedef struct { float soften, vjit, timing, drag; int alt, ghost; } hum_role_t;
static const hum_role_t HUM_ROLES[ENG_HUM_ROLES] = {
    { 0.30f,  4.0f, 0.4f, 0.0f, 0, 0 },   /* kick: tight and strong */
    { 0.60f,  8.0f, 1.4f, 1.0f, 0, 1 },   /* snare: a slight drag, the odd ghost / flam */
    { 1.00f, 10.0f, 2.0f, 0.0f, 1, 0 },   /* hat: the most drift, hand to hand */
    { 0.80f, 10.0f, 1.8f, 0.0f, 0, 1 },   /* perc */
    { 0.50f,  8.0f, 1.2f, 0.0f, 0, 0 },   /* tom */
    { 0.40f,  6.0f, 1.2f, 0.0f, 0, 0 },   /* cymbal */
    { 0.00f,  0.0f, 0.0f, 0.0f, 0, 0 },   /* tight: untouched */
};
static uint32_t hum_hash(uint32_t a, uint32_t b, uint32_t c) {
    uint32_t h = a * 0x9E3779B1u ^ (b + 0x7F4A7C15u) * 0x85EBCA6Bu ^ (c + 0x165667B1u) * 0xC2B2AE35u;
    h ^= h >> 15; h *= 0x2C1B3C6Du; h ^= h >> 12; h *= 0x297A2D39u; h ^= h >> 15;
    return h;
}
static float hum_noise(uint32_t seed, int32_t k, uint32_t salt) {   /* -1..1 */
    return (float)(hum_hash(seed, (uint32_t)k, salt) & 0xFFFF) / 32767.5f - 1.0f;
}
static float hum_smooth(uint32_t seed, int32_t p, int span) {         /* -1..1, gliding over `span` steps */
    const int32_t i = p >= 0 ? p / span : (p - span + 1) / span;
    const float f = (float)(p - i * span) / (float)span, u = f * f * (3.0f - 2.0f * f);
    const float a = hum_noise(seed, i, 7), b = hum_noise(seed, i + 1, 7);
    return a + (b - a) * u;
}
/* Where step p sits in the bar: 0 the downbeat, 1 beat 3, 2 beats 2 / 4, 3 8ths, 4 16ths. */
static int hum_weight(int32_t p) {
    const int q = (int)(((p % 16) + 16) % 16);
    return q == 0 ? 0 : q == 8 ? 1 : (q & 3) == 0 ? 2 : (q & 1) == 0 ? 3 : 4;
}
/* Does lane l hit at track position p (hand hit or Euclid)? */
static int lane_hits_at(const eng_track_t *tr, const eng_lane_t *l, int32_t p) {
    if (p < 0) return 0;
    if (l->esteps) return (int)((l->epat >> (p % l->esteps)) & 1);
    return l->hits[tr->start + eng_dir_index(tr->dir, p, tr->length)].on;
}

/* HUM on lane k's step s at position p (hit = a real hit; else maybe a ghost).
 * -> 1 if s should play; *flam = play a grace hit just before it. */
static int hum_apply(const eng_track_t *tr, int t, int k, int32_t p, int acc, int hit, eng_step_t *s, int *flam) {
    *flam = 0;
    const int h = tr->hum;
    const eng_lane_t *l = &tr->drum.lane[k];
    const hum_role_t *r = &HUM_ROLES[l->role < ENG_HUM_ROLES ? l->role : 0];
    const uint32_t seed = (uint32_t)(t * 16 + k + 1);
    const int w = hum_weight(p);
    if (!hit) {                                               /* a ghost note: the odd soft one leading into a hit */
        if (h < 11 || !r->ghost || w < 3 || !lane_hits_at(tr, l, p + 1)) return 0;
        const float g = (float)(h - 10) / 6.0f;
        if ((hum_noise(seed, p, 3) + 1.0f) * 0.5f >= 0.10f * g) return 0;
        s->count = 1; s->notes[0] = l->note; s->len32 = l->len32; s->prob = 100; s->ratchet = 1;
        s->vel = (uint8_t)clampi((int)(22 + 6 * hum_noise(seed, p, 4)), 1, 127);
        return 1;
    }
    return hum_hit(h, l->role, seed, p, acc, s, flam);
}

/* HUM on a real hit (any track): velocity, timing, the odd flam, by role. */
static int hum_hit(int h, int role, uint32_t seed, int32_t p, int acc, eng_step_t *s, int *flam) {
    *flam = 0;
    const hum_role_t *r = &HUM_ROLES[role >= 0 && role < ENG_HUM_ROLES ? role : 0];
    const int w = hum_weight(p);
    if (!h || role >= ENG_HUM_ROLE_TIGHT) return 1;
    const float a = (float)h / 16.0f;
    float v = (float)s->vel;
    if (!acc) {
        v *= 1.0f - a * r->soften * (float)w / 4.0f * 0.4f;   /* offbeats and 16ths softer */
        if (r->alt && (p & 1)) v *= 1.0f - 0.15f * a;          /* hats: the weaker hand */
    }
    if (w == 0) v += 6.0f * a;                                 /* downbeats strong */
    v += hum_noise(seed, p, 1) * r->vjit * a;
    s->vel = (uint8_t)clampi((int)lroundf(v), 1, 127);
    if (h >= 6) {                                              /* timing: drifts over a few hits */
        const float ta = (float)(h - 5) / 11.0f;
        float d = hum_smooth(seed, p, 4) * r->timing * ta * 1.5f + r->drag * ta;
        if (w == 0 || acc) d *= 0.3f;                          /* downbeats and accents stay put */
        s->nudge = (int8_t)clampi(s->nudge + (int)lroundf(d), -ENG_NUDGE_MAX, ENG_NUDGE_MAX);
    }
    if (h >= 11 && r->ghost && w <= 2) {                       /* the odd flam on a backbeat */
        const float g = (float)(h - 10) / 6.0f;
        if ((hum_noise(seed, p, 5) + 1.0f) * 0.5f < 0.2f * g) *flam = 1;
    }
    return 1;
}

/* What lane k plays at track position p, as a one-note step (count 0 =
 * nothing); *flam: HUM adds a grace hit. */
static void drum_step(const engine_t *e, int t, const eng_track_t *tr, int k, int32_t p, eng_step_t *s, int *flam) {
    const eng_lane_t *l = &tr->drum.lane[k];
    memset(s, 0, sizeof *s);
    *flam = 0;
    (void)e;
    if (p < 0) return;
    int acc = 0, hit = 0;
    if (l->esteps) {
        const int i = (int)(p % l->esteps);
        if ((l->epat >> i) & 1) {
            hit = 1;
            s->vel = l->evel[i] ? l->evel[i] : l->vel; s->len32 = l->len32; s->prob = 100; s->ratchet = 1;
            acc = (int)((l->accent[i >> 6] >> (i & 63)) & 1);
        }
    } else {
        const int idx = tr->start + eng_dir_index(tr->dir, p, tr->length);
        const eng_hit_t *h = &l->hits[idx];
        if (h->on) {
            hit = 1;
            s->vel = h->vel; s->len32 = h->len32; s->cond = h->cond; s->prob = h->prob;
            s->ratchet = h->ratchet; s->rvel = h->rvel; s->nudge = h->nudge;
            acc = (int)((l->accent[idx >> 6] >> (idx & 63)) & 1);
        }
    }
    if (hit) {
        s->count = 1;
        s->notes[0] = l->note;
        if ((l->accent[0] | l->accent[1]) && tr->accent) s->vel = (uint8_t)accent_vel(s->vel, acc, tr->accent);   /* a lane with accents */
    }
    if (tr->hum && !hum_apply(tr, t, k, p, acc, hit, s, flam)) { s->count = 0; return; }
    if (!s->count) return;
    s->nudge = (int8_t)clampi(s->nudge + l->shift, -ENG_NUDGE_MAX, ENG_NUDGE_MAX);
    s->prob = (uint8_t)clampi(s->prob * l->prob / 100, 1, 100);
}

/* GROOVE: a step's place in the groove (its 16th from the origin), moved and
 * accented as the table says, scaled by the amount and the drum's role:
 * TIGHT never moves, KICK half, SNARE three quarters, the rest fully. A step
 * between 16ths (1/32, triplets) plays as written. */
static void groove_apply(const engine_t *e, const eng_track_t *tr, int32_t pos, int role, eng_step_t *s) {
    if (!e->groove.on || !s->count || e->groove.len <= 0 || pos < 0) return;
    const int64_t q = (int64_t)pos * tr->pps;
    if (q % ENG_PULSES_16TH) return;
    const int i = (int)((q / ENG_PULSES_16TH) % e->groove.len);
    const int sc = e->groove.amount * (role == ENG_HUM_ROLE_TIGHT ? 0 : role == ENG_HUM_KICK ? 50 : role == ENG_HUM_SNARE ? 75 : 100);
    if (!sc) return;
    s->nudge = (int8_t)clampi(s->nudge + e->groove.nud[i] * sc * ENG_PULSES_16TH / (10000 * tr->pps), -ENG_NUDGE_MAX, ENG_NUDGE_MAX);   /* (a step's nudge: 24ths of the step) */
    s->vel = (uint8_t)clampi(s->vel + e->groove.vel[i] * sc / 10000, 1, 127);
}

/* A flam: a soft grace hit, and the hit itself 2/24 of a step after it. */
static void drum_schedule(engine_t *e, const eng_track_t *tr, eng_step_t *s, int flam, double step_samples, int32_t delay) {
    if (flam) {
        eng_step_t g = *s;
        g.vel = (uint8_t)clampi(s->vel * 45 / 100, 1, 127); g.ratchet = 1;
        schedule_step(e, tr, &g, step_samples, delay, -1);
        delay += (int32_t)(2 * step_samples / 24.0);
    }
    schedule_step(e, tr, s, step_samples, delay, -1);
}

/* A Drum track's step boundary: each lane as a Notes track would play its
 * step (late notes now, the next step's early notes before the boundary). */
static void drum_fire(engine_t *e, int t, eng_track_t *tr, int32_t pos, int fresh, double step_samples) {
    const double tick = step_samples / 24.0;
    const int32_t sw_now = swing_late(e, pos, step_samples), sw_next = swing_late(e, pos + 1, step_samples);
    for (int k = 0; k < ENG_DRUM_LANES; k++) {
        if (tr->drum.lane[k].mute) continue;
        eng_step_t s, nx;
        int fl, fln;
        drum_step(e, t, tr, k, pos, &s, &fl);
        groove_apply(e, tr, pos, tr->drum.lane[k].role, &s);
        if (s.count && (s.nudge >= 0 || fresh) && step_plays(e, t, &s, pos))
            drum_schedule(e, tr, &s, fl, step_samples, sw_now + (s.nudge >= 0 ? (int32_t)(s.nudge * tick) : 0));
        drum_step(e, t, tr, k, pos + 1, &nx, &fln);
        groove_apply(e, tr, pos + 1, tr->drum.lane[k].role, &nx);
        if (nx.count && nx.nudge < 0 && step_plays(e, t, &nx, pos + 1))
            drum_schedule(e, tr, &nx, fln, step_samples, sw_next + (int32_t)((24 + nx.nudge) * tick));
    }
}

void eng_set_drum(engine_t *e, int track, int on, int accent) {
    if (track < 0 || track >= ENG_TRACKS) return;
    eng_track_t *tr = tgt(e, track);
    if (tr->drum.on && !on && !e->bank_edit) release_channel(e, tr->channel);
    tr->drum.on = on ? 1 : 0;
    tr->accent = clampi(accent, 0, 127);
}

void eng_set_accent(engine_t *e, int track, int accent) {
    if (track < 0 || track >= ENG_TRACKS) return;
    tgt(e, track)->accent = clampi(accent, 0, 127);
}

void eng_set_hum(engine_t *e, int track, int amount) {
    if (track < 0 || track >= ENG_TRACKS) return;
    tgt(e, track)->hum = clampi(amount, 0, ENG_HUM_MAX);
    if (!e->bank_edit) e->mot_saved[track] &= (uint16_t)~(1u << ENG_MOT_HUM);
}

void eng_set_track_role(engine_t *e, int track, int role) {
    if (track < 0 || track >= ENG_TRACKS) return;
    eng_track_t *tr = tgt(e, track);
    tr->mel = role < 0;
    tr->trole = role < 0 ? ENG_HUM_PERC : clampi(role, 0, ENG_HUM_ROLES - 1);
}

void eng_set_drum_role(engine_t *e, int track, int lane, int role) {
    if (track < 0 || track >= ENG_TRACKS || lane < 0 || lane >= ENG_DRUM_LANES) return;
    tgt(e, track)->drum.lane[lane].role = (uint8_t)clampi(role, 0, ENG_HUM_ROLES - 1);
}

/* ---- FOLLOW ---- */

void eng_set_follow(engine_t *e, int track, int on, int harm, int mode) {
    if (track < 0 || track >= ENG_TRACKS) return;
    e->tracks[track].follow = on ? 1 : 0;
    e->tracks[track].harm = clampi(harm, -14, 14);
    e->mot_saved[track] &= (uint16_t)~(1u << ENG_MOT_HARM);
    e->tracks[track].fmode = mode ? 1 : 0;
}
void eng_set_chord_src(engine_t *e, int track) {
    e->csrc = track >= 0 && track < ENG_TRACKS ? track : -1;
    e->clast = 0;
}
void eng_set_chord_deg(engine_t *e, int step, int deg) {
    if (step >= 0 && step < ENG_MAX_STEPS) e->cdeg[step] = (int8_t)(deg <= ENG_CHORD_REST ? ENG_CHORD_REST : clampi(deg, -60, 60));
}
/* The chord source's step now (by its own position, rate, loop and
 * direction): its root in scale steps from home, octaves and all (a rest:
 * the last one); SHIFT moves the follower exactly that (+ its own interval):
 * the chord goes down, so does the follower (user, 2026-12-02). */
static int follows(const engine_t *e, int track) {
    if (track < 0 || track >= ENG_TRACKS || e->csrc < 0 || track == e->csrc) return 0;
    return e->tracks[track].follow && !e->tracks[track].drum.on;
}
/* The chord source's root now, as a scale degree (a rest: the last one). */
static int follow_root(const engine_t *e) {
    const eng_track_t *src = &e->tracks[e->csrc];
    int d = e->clast;
    const int32_t tp = e->cur_tp[e->csrc];
    if (tp >= 0 && src->pps > 0 && src->length > 0) {
        const int idx = src->start + eng_dir_index(src->dir, tp / src->pps, src->length);
        if (idx >= 0 && idx < ENG_MAX_STEPS && e->cdeg[idx] != ENG_CHORD_REST) d = e->cdeg[idx];
    }
    ((engine_t *)e)->clast = d;
    return d;
}
int eng_follow_degrees(const engine_t *e, int track) {
    if (!follows(e, track)) return 0;
    const eng_track_t *tr = &e->tracks[track];
    if (tr->fmode) return tr->harm;                      /* VOICE: the note moves in eng_follow_voice; HARM on top */
    return follow_root(e) + tr->harm;
}
void eng_set_follow_shape(engine_t *e, int track, int range, int centre, int phrase) {
    if (track < 0 || track >= ENG_TRACKS) return;
    e->tracks[track].frange = clampi(range, 0, 96);
    e->tracks[track].fcentre = clampi(centre, 0, 127);
    e->tracks[track].fphrase = clampi(phrase, 0, ENG_PHR_COUNT - 1);
}
/* PHRS: a shape across the follower's loop, -1..1, scaled to half its zone
 * (in scale steps; no zone: 4 scale steps). Always lines up with the loop. */
int eng_follow_phrase(const engine_t *e, int track) {
    if (!follows(e, track)) return 0;
    const eng_track_t *tr = &e->tracks[track];
    if (!tr->fphrase) return 0;
    const int pps = tr->gen.on ? (tr->gen.pps > 0 ? tr->gen.pps : ENG_PULSES_16TH) : (tr->pps > 0 ? tr->pps : ENG_PULSES_16TH);
    const int len = tr->gen.on ? (tr->gen.steps > 0 ? tr->gen.steps : 16) : (tr->length > 0 ? tr->length : 16);
    const int32_t tp = e->cur_tp[track];
    const int k = tp < 0 ? 0 : (int)((tp / pps) % len);
    const float p = ((float)k + 0.5f) / (float)len;
    float u = 0.0f;
    switch (tr->fphrase) {
    case ENG_PHR_RISE: u = 2.0f * p - 1.0f; break;
    case ENG_PHR_FALL: u = 1.0f - 2.0f * p; break;
    case ENG_PHR_ARCH: u = 1.0f - 2.0f * fabsf(2.0f * p - 1.0f); break;
    case ENG_PHR_VALLEY: u = 2.0f * fabsf(2.0f * p - 1.0f) - 1.0f; break;
    case ENG_PHR_SINE: u = sinf(6.2831853f * p); break;
    default: {                                           /* RANDOM: a fixed contour, a value per step */
        uint32_t h = (uint32_t)(k + 1) * 2654435761u ^ (uint32_t)(track + 1) * 40503u;
        h ^= h >> 15; h *= 2246822519u; h ^= h >> 13;
        u = (float)(h & 0xffff) / 32767.5f - 1.0f;
    }
    }
    int n = 0;
    for (int b = 0; b < 12; b++) n += (e->scale_mask >> b) & 1;
    const int amp = tr->frange ? (tr->frange / 2) * n / 12 : 4;
    return (int)lroundf(u * (float)amp);
}
/* RNGE: a note outside the zone jumps an octave back in (as often as needed). */
int eng_follow_range(const engine_t *e, int track, int note) {
    if (!follows(e, track)) return note;
    const eng_track_t *tr = &e->tracks[track];
    if (!tr->frange) return note;
    const int lo = tr->fcentre - tr->frange / 2, hi = lo + tr->frange;
    while (note > hi && note - 12 >= lo) note -= 12;
    while (note < lo && note + 12 <= hi) note += 12;
    if (note >= lo && note <= hi) return note;
    /* a zone narrower than an octave: the nearest scale note inside it */
    const int c = note > hi ? hi : lo, dir = note > hi ? -1 : 1;
    for (int m = c, k = 0; k <= hi - lo; k++, m += dir) {
        if (m < 0 || m > 127) break;
        if ((e->scale_mask >> (((m - e->root) % 12 + 12) % 12)) & 1) return m;
    }
    return c < 0 ? 0 : c > 127 ? 127 : c;
}
int eng_follow_voice(const engine_t *e, int track, int note) {
    if (!follows(e, track)) return note;
    const eng_track_t *tr = &e->tracks[track];
    if (!tr->fmode) return note;                         /* SHIFT (Gen too, user 2026-12-04): the line moves with the chord */
    if (tr->gen.on) {                                    /* Gen, VOICE: chord notes on the strong (even) steps, scale notes passing between */
        const int pps = tr->gen.pps > 0 ? tr->gen.pps : ENG_PULSES_16TH;
        const int32_t tp = e->cur_tp[track];
        if (tp < 0 || ((tp / pps) & 1)) return note;
    }
    int pcs[12], n = 0;
    for (int k = 0; k < 12; k++) if ((e->scale_mask >> k) & 1) pcs[n++] = k;
    if (n < 5) return note;
    const int d = ((follow_root(e) % n) + n) % n;         /* the chord's degree (its octave doesn't matter here) */
    const int c0 = pcs[d], c1 = pcs[(d + 2) % n], c2 = pcs[(d + 4) % n];   /* the triad on the root, in the scale */
    for (int x = 0; x <= 6; x++) {                       /* the nearest chord note; a tie goes up (G under F: A) */
        for (int sgn = 1; sgn >= -1; sgn -= 2) {
            const int m = note + sgn * x;
            if (m < 0 || m > 127) continue;
            const int pc = ((m - e->root) % 12 + 12) % 12;
            if (pc == c0 || pc == c1 || pc == c2) return m;
            if (!x) break;
        }
    }
    return note;
}

void eng_set_drum_choke(engine_t *e, int track, int lane, int group) {
    if (track < 0 || track >= ENG_TRACKS || lane < 0 || lane >= ENG_DRUM_LANES) return;
    tgt(e, track)->drum.lane[lane].choke = (uint8_t)clampi(group, 0, 2);
}

void eng_set_drum_lane(engine_t *e, int track, int lane, int note, int vel, int len32, int prob, int mute,
                       int shift, int esteps, int ehits, int erot, const uint64_t *accent) {
    if (track < 0 || track >= ENG_TRACKS || lane < 0 || lane >= ENG_DRUM_LANES) return;
    eng_lane_t *l = &tgt(e, track)->drum.lane[lane];
    l->note = (int8_t)clampi(note, 0, 127);
    l->vel = (uint8_t)clampi(vel, 1, 127);
    l->len32 = (uint8_t)clampi(len32, 1, ENG_LEN_MAX);
    l->prob = (uint8_t)clampi(prob, 1, 100);
    l->mute = mute ? 1 : 0;
    l->shift = (int8_t)clampi(shift, -ENG_NUDGE_MAX, ENG_NUDGE_MAX);
    const uint8_t es = (uint8_t)clampi(esteps, 0, EUC_MAX_STEPS);
    const uint64_t ep = es ? euc_pattern(ehits, es, erot) : 0;
    if (es != l->esteps || ep != l->epat) memset(l->evel, 0, sizeof l->evel);   /* hits moved: their edits are sent again */
    l->esteps = es;
    l->epat = ep;
    for (int w = 0; w < ENG_MAX_STEPS / 64; w++) l->accent[w] = accent ? accent[w] : 0;
}

void eng_set_drum_hit(engine_t *e, int track, int lane, int index, int on, int vel, int len32, int nudge,
                      int cond, int prob, int ratchet, int rvel) {
    if (track < 0 || track >= ENG_TRACKS || lane < 0 || lane >= ENG_DRUM_LANES || index < 0 || index >= ENG_MAX_STEPS) return;
    eng_hit_t *h = &tgt(e, track)->drum.lane[lane].hits[index];
    h->on = on ? 1 : 0;
    h->vel = (uint8_t)clampi(vel, 1, 127);
    h->len32 = (uint8_t)clampi(len32, 1, ENG_LEN_MAX);
    h->nudge = (int8_t)clampi(nudge, -ENG_NUDGE_MAX, ENG_NUDGE_MAX);
    h->cond = (uint8_t)clampi(cond, 0, ENG_COND_COUNT - 1);
    h->prob = (uint8_t)clampi(prob, 1, 100);
    h->ratchet = (uint8_t)clampi(ratchet, 1, ENG_RATCHET_MAX);
    h->rvel = (int8_t)clampi(rvel, -100, 100);
}

void eng_set_drum_evel(engine_t *e, int track, int lane, int offset, const int32_t *vel, int n) {
    if (track < 0 || track >= ENG_TRACKS || lane < 0 || lane >= ENG_DRUM_LANES) return;
    eng_lane_t *l = &tgt(e, track)->drum.lane[lane];
    for (int k = 0; k < n; k++) if (offset + k >= 0 && offset + k < ENG_MAX_STEPS) l->evel[offset + k] = (uint8_t)clampi(vel[k], 0, 127);
}

void eng_set_drum_lane_hits(engine_t *e, int track, int lane, const uint64_t *on) {
    if (track < 0 || track >= ENG_TRACKS || lane < 0 || lane >= ENG_DRUM_LANES) return;
    eng_lane_t *l = &tgt(e, track)->drum.lane[lane];
    for (int i = 0; i < ENG_MAX_STEPS; i++) if (!((on[i >> 6] >> (i & 63)) & 1)) l->hits[i].on = 0;
}

void eng_drum_clear(engine_t *e, int track) {
    if (track < 0 || track >= ENG_TRACKS) return;
    eng_track_t *tr = tgt(e, track);
    for (int k = 0; k < ENG_DRUM_LANES; k++) memset(tr->drum.lane[k].hits, 0, sizeof tr->drum.lane[k].hits);
}

/* A DRUM-type Notes / Chords track's HUM on its step at pos (tmp: the copy). */
static const eng_step_t *track_hum(const eng_track_t *tr, int t, const eng_step_t *s, int32_t pos, eng_step_t *tmp, int *flam) {
    *flam = 0;
    if (!tr->hum || !s->count || s->len32 == ENG_LEN_INF) return s;
    *tmp = *s;
    hum_hit(tr->hum, tr->trole, (uint32_t)(t * 16 + 1), pos, 0, tmp, flam);
    return tmp;
}
/* A step, with HUM's grace hit just before it when it flams. */
static void hum_schedule(engine_t *e, const eng_track_t *tr, const eng_step_t *s, int flam, double step_samples, int32_t delay, int idx) {
    if (flam) {
        eng_step_t g = *s;
        g.vel = (uint8_t)clampi(s->vel * 45 / 100, 1, 127); g.ratchet = 1;
        schedule_step(e, tr, &g, step_samples, delay, -1);
        delay += (int32_t)(2 * step_samples / 24.0);
    }
    schedule_step(e, tr, s, step_samples, delay, idx);
}

/* ---- motion ---- */

static void mot_unkeep(engine_t *e, int t, int m);

void eng_set_motion(engine_t *e, int track, int lane, int from, const int32_t *v, int n) {
    if (track < 0 || track >= ENG_TRACKS || lane < 0 || lane >= ENG_MOT_LANES) return;
    eng_track_t *tr = tgt(e, track);
    for (int k = 0; k < n; k++) {
        const int i = from + k;
        if (i < 0 || i >= ENG_MAX_STEPS) continue;
        tr->mot[lane][i] = (int16_t)(v[k] <= ENG_MOT_NONE ? ENG_MOT_NONE : clampi(v[k], -32767, 32767));
    }
    int any = 0;
    for (int i = 0; i < ENG_MAX_STEPS && !any; i++) any = tr->mot[lane][i] != ENG_MOT_NONE;
    if (any) tr->mot_on |= (uint16_t)(1u << lane); else tr->mot_on &= (uint16_t)~(1u << lane);
}

void eng_clear_motion(engine_t *e, int track, int lane) {
    if (track < 0 || track >= ENG_TRACKS || lane >= ENG_MOT_LANES) return;
    eng_track_t *tr = tgt(e, track);
    for (int m = lane < 0 ? 0 : lane; m < (lane < 0 ? ENG_MOT_LANES : lane + 1); m++) {
        for (int i = 0; i < ENG_MAX_STEPS; i++) tr->mot[m][i] = ENG_MOT_NONE;
        tr->mot_on &= (uint16_t)~(1u << m);
        if (!e->bank_edit && m >= 8) mot_unkeep(e, track, m);
    }
}

void eng_set_motion_cc(engine_t *e, int track, int k, int num, int ch, int base) {
    if (track < 0 || track >= ENG_TRACKS || k < 0 || k >= 8) return;
    e->mcc[track][k].num = (int8_t)clampi(num, 0, 127);
    e->mcc[track][k].ch = (int8_t)(ch < 0 ? -1 : clampi(ch, 0, 15));
    e->mcc[track][k].base = (int16_t)(base < 0 ? -1 : clampi(base, 0, 127));
}

/* A lane's own setting back (what motion replaced). */
static void mot_unkeep(engine_t *e, int t, int m) {
    if (m == ENG_MOT_SONG) { e->msong_on &= ~(1u << t); return; }
    if (!(e->mot_saved[t] & (1u << m))) return;
    const int32_t v = e->mot_live[t][m];
    switch (m) {
    case ENG_MOT_TRANS: e->ktrans[t] = v; break;
    case ENG_MOT_LDEP:  e->lfo[t].depth = v; break;
    case ENG_MOT_LRATE: e->lfo[t].rate = v; break;
    case ENG_MOT_HARM:  e->tracks[t].harm = v; break;
    case ENG_MOT_HUM:   e->tracks[t].hum = v; break;
    default: break;
    }
    e->mot_saved[t] &= (uint16_t)~(1u << m);
}

void eng_motion_hold(engine_t *e, int track, int lanes) {
    if (track < 0 || track >= ENG_TRACKS) return;
    e->mot_hold[track] = (uint16_t)lanes;
    for (int k = 0; k < 8; k++) if (lanes & (1 << k)) e->mgl[track][k].len = 0;   /* the hand has it: no glide */
    for (int m = 8; m < ENG_MOT_LANES; m++) if (lanes & (1 << m)) mot_unkeep(e, track, m);   /* and its own setting */
}

static void mot_cc_send(engine_t *e, int t, int k, int v) {
    if (v == e->mgl[t][k].last) return;
    const int ch = e->mcc[t][k].ch;
    if (ch >= 0) mo_cc_on(e->out, t, ch, e->mcc[t][k].num, v); else mo_cc(e->out, t, e->mcc[t][k].num, v);
    eng_pass_cc(e, t, e->mcc[t][k].num, ch, v);
    e->mgl[t][k].last = (int16_t)v;
    lfo_t *l = &e->lfo[t];                                /* an LFO on this CC moves from here now */
    if (l->dest == LFO_CC && l->cc == e->mcc[t][k].num && l->cc_ch == ch) l->cc_base = v;
}

/* Keep a live value before motion replaces it (put back at Stop). */
static void mot_keep(engine_t *e, int t, int m, int32_t live) {
    if (e->mot_saved[t] & (1u << m)) return;
    e->mot_saved[t] |= (uint16_t)(1u << m);
    e->mot_live[t][m] = live;
}

/* Track t's step idx has come round: its motion. The CC knobs glide on to
 * the next step's value (if it has one) over the step. */
static void motion_step(engine_t *e, int t, eng_track_t *tr, int idx, int next, double step_samples) {
    const uint16_t on = tr->mot_on & (uint16_t)~e->mot_hold[t];
    if (idx < 0 || idx >= ENG_MAX_STEPS) return;
    for (int m = 0; m < ENG_MOT_LANES; m++) {
        if (e->mot_hold[t] & (1u << m)) continue;
        if (!(on & (1u << m))) { if (m >= 8) mot_unkeep(e, t, m); continue; }   /* (a pattern without it: its own setting) */
        const int v = tr->mot[m][idx];
        if (m < 8) {
            const int nv = next >= 0 && next < ENG_MAX_STEPS ? tr->mot[m][next] : ENG_MOT_NONE;
            if (v != ENG_MOT_NONE) mot_cc_send(e, t, m, clampi(v, 0, 127));
            else if (e->mcc[t][m].base >= 0) mot_cc_send(e, t, m, e->mcc[t][m].base);   /* nothing recorded here: the knob's own */
            if (v != ENG_MOT_NONE && nv != ENG_MOT_NONE && nv != v) {
                e->mgl[t][m].from = (int16_t)clampi(v, 0, 127); e->mgl[t][m].to = (int16_t)clampi(nv, 0, 127);
                e->mgl[t][m].at = 0; e->mgl[t][m].len = (int32_t)step_samples;
            } else e->mgl[t][m].len = 0;
            continue;
        }
        if (v == ENG_MOT_NONE) { mot_unkeep(e, t, m); continue; }   /* nothing recorded here: its own setting */
        switch (m) {
        case ENG_MOT_SONG:  e->msong[t] = clampi(v, -48, 48); e->msong_on |= 1u << t; break;
        case ENG_MOT_TRANS: mot_keep(e, t, m, e->ktrans[t]); e->ktrans[t] = clampi(v, -48, 48); break;
        case ENG_MOT_LDEP:  mot_keep(e, t, m, e->lfo[t].depth); e->lfo[t].depth = clampi(v, -100, 100); break;
        case ENG_MOT_LRATE: mot_keep(e, t, m, e->lfo[t].rate); e->lfo[t].rate = e->lfo[t].sync ? clampi(v, 1, 96 * 64) : clampi(v, 50, 30000); break;
        case ENG_MOT_HARM:  mot_keep(e, t, m, tr->harm); tr->harm = clampi(v, -14, 14); break;
        case ENG_MOT_HUM:   mot_keep(e, t, m, tr->hum); tr->hum = clampi(v, 0, ENG_HUM_MAX); break;
        default: break;
        }
    }
}

/* The CC glides, a block on. */
static void motion_glide(engine_t *e, int frames) {
    for (int t = 0; t < ENG_TRACKS; t++)
        for (int k = 0; k < 8; k++) {
            __typeof__(e->mgl[0][0]) *g = &e->mgl[t][k];
            if (g->len <= 0) continue;
            g->at += frames;
            if (g->at >= g->len) { g->len = 0; continue; }       /* the next step sends its own */
            mot_cc_send(e, t, k, g->from + (int)((double)(g->to - g->from) * g->at / g->len));
        }
}

/* Stop: the live values motion replaced come back. */
static void motion_restore(engine_t *e) {
    if (e->step_fn) for (int t = 0; t < ENG_TRACKS; t++) e->step_fn(e->step_ctx, t, -1, e->cur_offset);   /* the knobs' own values back */
    for (int t = 0; t < ENG_TRACKS; t++) {
        const uint16_t s = e->mot_saved[t];
        for (int k = 0; k < 8; k++) e->mgl[t][k].len = 0;
        e->msong_on &= ~(1u << t);
        if (!s) continue;
        if (s & (1u << ENG_MOT_TRANS)) e->ktrans[t] = e->mot_live[t][ENG_MOT_TRANS];
        if (s & (1u << ENG_MOT_LDEP)) e->lfo[t].depth = e->mot_live[t][ENG_MOT_LDEP];
        if (s & (1u << ENG_MOT_LRATE)) e->lfo[t].rate = e->mot_live[t][ENG_MOT_LRATE];
        if (s & (1u << ENG_MOT_HARM)) e->tracks[t].harm = e->mot_live[t][ENG_MOT_HARM];
        if (s & (1u << ENG_MOT_HUM)) e->tracks[t].hum = e->mot_live[t][ENG_MOT_HUM];
        e->mot_saved[t] = 0;
    }
}

static void fire_steps(engine_t *e) {
    double spp = samples_per_pulse(e);
    for (int t = 0; t < ENG_TRACKS; t++) {
        eng_track_t *tr = &e->tracks[t];
        const int32_t tp = track_tp(e, tr);
        if (tp >= 0 && e->step_fn && t < 16 && tp % tr->pps != 0 && !tr->muted) {   /* between steps: the points recorded there */
            const int sub = (int)((tp % tr->pps) * ENG_SUB / tr->pps);
            if (sub != e->step_sub[t]) {
                e->step_sub[t] = (int8_t)sub;
                e->step_fn(e->step_ctx, t, (tr->start + eng_dir_index(tr->dir, tp / tr->pps, tr->length)) * ENG_SUB + sub, e->cur_offset);
            }
        }
        if (tp < 0 || tp % tr->pps != 0) continue;
        int32_t pos = tp / tr->pps;
        int fresh = tr->fresh;
        tr->fresh = 0;
        pass_step(e, t, tr, tp, pos);
        if (tr->muted) continue;
        if (t == 0) e->steps_fired++;
        if (e->step_fn) { if (t < 16) e->step_sub[t] = 0; e->step_fn(e->step_ctx, t, (tr->start + eng_dir_index(tr->dir, pos, tr->length)) * ENG_SUB, e->cur_offset); }   /* before its notes */
        if (tr->mot_on || e->mot_saved[t] || ((e->msong_on >> t) & 1u))   /* motion: before its notes (a transpose lands on them) */
            motion_step(e, t, tr, tr->start + eng_dir_index(tr->dir, pos, tr->length), tr->start + eng_dir_index(tr->dir, pos + 1, tr->length), spp * tr->pps);
        if (e->rep[t].rate) continue;         /* beat repeat: it plays instead; the track keeps its place */
        if (tr->euc.on || tr->gen.on || tr->poly.on) continue;   /* Euclid / Gen / POLY: they play instead */
        if (tr->drum.on || tr->arp.on) inf_release(e, tr->channel, -1, 0);   /* (no INF notes there) */
        if (tr->drum.on) { drum_fire(e, t, tr, pos, fresh, spp * tr->pps); continue; }
        if (tr->arp.on) {                     /* Arp: the step's chord becomes a run */
            const eng_step_t *as = &tr->steps[tr->start + eng_dir_index(tr->dir, pos, tr->length)];
            if (step_plays(e, t, as, pos)) start_step_run(e, tr, as);
            continue;
        }
        double step_samples = spp * tr->pps;
        double tick = step_samples / 24.0;
        /* Swing: odd steps (the 2nd of each pair) start late by up to half a step (a GROOVE instead: its table). */
        const int32_t sw_now = swing_late(e, pos, step_samples), sw_next = swing_late(e, pos + 1, step_samples);
        eng_step_t tmp_s, tmp_n, hum_s, hum_n, gro_s, gro_n;
        int flam_s = 0, flam_n = 0;
        const int si = tr->start + eng_dir_index(tr->dir, pos, tr->length), ni = tr->start + eng_dir_index(tr->dir, pos + 1, tr->length);
        const eng_step_t *s = phrase_step(e, tr, &tr->steps[si], pos, &tmp_s);
        s = track_hum(tr, t, s, pos, &hum_s, &flam_s);         /* a DRUM-type track's HUM (the same at either boundary) */
        const int grooved = e->groove.on && (e->groove.mel || !tr->mel);   /* GROOVE: DRUMS only leaves MEL tracks as written */
        const int nud_s = s->nudge;                            /* (before GROOVE: its move is the song's, left out of pass capture) */
        if (grooved && s->count) { gro_s = *s; groove_apply(e, tr, pos, tr->trole, &gro_s); s = &gro_s; }
        if (s->len32 != ENG_LEN_INF || !s->count) inf_release(e, tr->channel, si, 0);   /* its place passed, no longer INF: its drone ends */
        if (s->nudge >= 0 || fresh) {
            if (step_plays(e, t, s, pos)) {
                e->sched_feel = sw_now + (s->nudge >= 0 ? (int32_t)(s->nudge * tick) : 0) - (nud_s >= 0 ? (int32_t)(nud_s * tick) : 0);
                hum_schedule(e, tr, s, flam_s, step_samples, sw_now + (s->nudge >= 0 ? (int32_t)(s->nudge * tick) : 0), si);
                e->sched_feel = 0;
            }
        }
        const eng_step_t *nx = phrase_step(e, tr, &tr->steps[ni], pos + 1, &tmp_n);
        nx = track_hum(tr, t, nx, pos + 1, &hum_n, &flam_n);
        const int nud_n = nx->nudge;
        if (grooved && nx->count) { gro_n = *nx; groove_apply(e, tr, pos + 1, tr->trole, &gro_n); nx = &gro_n; }
        if (nx->nudge < 0 && step_plays(e, t, nx, pos + 1)) {
            e->sched_feel = sw_next + (int32_t)((nx->nudge - nud_n) * tick);
            hum_schedule(e, tr, nx, flam_n, step_samples, sw_next + (int32_t)((24 + nx->nudge) * tick), ni);
            e->sched_feel = 0;
        }
    }
}

/* Start every queued note that is due (delay <= 0), then count the rest down. */
static void run_pending(engine_t *e, int frames_elapsed) {
    e->pend_elapsed = frames_elapsed;                     /* a note queued again now is counted down in this pass too */
    for (int i = 0; i < e->npending; ) {
        eng_pending_t *p = &e->pending[i];
        p->delay -= frames_elapsed;
        if (p->delay <= 0) {
            const eng_pending_t q = *p;
            e->pending[i] = e->pending[--e->npending];     /* out first: play_note may queue it again (DRIFT) */
            e->no_drift = q.drifted; e->cur_step1 = q.step1; e->cap_ct1 = q.ct1;
            play_note(e, q.ch, q.note, q.vel, q.len);
            e->no_drift = 0; e->cur_step1 = 0; e->cap_ct1 = 0;
            continue;
        } else {
            i++;
        }
    }
    e->pend_elapsed = 0;
}

/* ---- beat repeat ---- */

static void repeat_hit(engine_t *e, int t) {
    const eng_track_t *tr = &e->tracks[t];
    __typeof__(e->rep[0]) *r = &e->rep[t];
    if (tr->muted || !r->n) return;
    int32_t gate = (int32_t)(samples_per_pulse(e) * r->rate / 2);   /* half the repeat */
    const int v = clampi(r->vel * e->rep_pct / 100, 1, 127);         /* STUTTER: the pad's strike / pressure */
    e->repeating = 1;
    for (int k = 0; k < r->n; k++) play_note(e, tr->channel, r->notes[k], v, gate < 1 ? 1 : gate);
    e->repeating = 0;
}

static void repeat_tick(engine_t *e) {
    for (int t = 0; t < ENG_TRACKS; t++) {
        const int32_t rate = e->rep[t].rate;
        if (rate && e->pulse > e->rep[t].start && (e->pulse - e->rep[t].start) % rate == 0) repeat_hit(e, t);
    }
}

void eng_set_repeat(engine_t *e, int track, int rate) {
    if (track < 0 || track >= ENG_TRACKS) return;
    __typeof__(e->rep[0]) *r = &e->rep[track];
    rate = clampi(rate, 0, 96);
    if (!rate) { r->rate = 0; return; }
    if (!r->rate) {                           /* starting: take the track's last notes, stop what is queued */
        const __typeof__(e->last[0]) *l = &e->last[track];
        r->n = l->n; r->vel = l->vel > 0 ? l->vel : 100;
        memcpy(r->notes, l->notes, sizeof r->notes);
        release_channel(e, e->tracks[track].channel);
    }
    r->rate = rate;
    r->start = e->pulse;
    if (e->playing && e->pulse >= 0) repeat_hit(e, track);   /* from the moment you press */
}

/* ---- drum rolls ---- */

static void roll_hit(engine_t *e, int t, int queue) {
    const eng_track_t *tr = &e->tracks[t];
    const int32_t rate = e->roll[t].rate;
    if (tr->muted) return;
    int32_t gate = (int32_t)(samples_per_pulse(e) * rate / 2);
    e->repeating = 1;
    for (int k = 0; k < e->roll[t].n; k++) play_note(e, tr->channel, e->roll[t].notes[k], e->roll[t].vel, gate < 1 ? 1 : gate);
    e->repeating = 0;
    if (!queue) return;                       /* stopped: nothing to record */
    for (int k = 0; k < e->roll[t].n; k++) {
        __typeof__(e->rhit[0]) *h = &e->rhit[e->rhit_head % ENG_RHITS];
        h->track = t; h->note = e->roll[t].notes[k]; h->vel = e->roll[t].vel; h->pulse = e->pulse; h->rate = rate; h->chord = k > 0;
        e->rhit_head++;
    }
}

static void roll_tick(engine_t *e) {
    if (e->pulse < 0) return;
    for (int t = 0; t < ENG_TRACKS; t++) {
        const int32_t rate = e->roll[t].rate;
        if (rate && e->pulse % rate == 0) roll_hit(e, t, 1);
    }
}

/* Stopped: a held roll runs on its own at the tempo, from the press. */
static void roll_free(engine_t *e, int frames) {
    if (e->playing) return;
    const double spp = samples_per_pulse(e);
    for (int t = 0; t < ENG_TRACKS; t++) {
        const int32_t rate = e->roll[t].rate;
        if (!rate) continue;
        e->roll[t].free += frames;
        if (e->roll[t].free >= rate * spp) { e->roll[t].free -= rate * spp; roll_hit(e, t, 0); }
    }
}

void eng_set_roll(engine_t *e, int track, int note, int vel, int rate) {
    eng_set_roll_chord(e, track, &note, 1, vel, rate);
}
void eng_set_roll_chord(engine_t *e, int track, const int *notes, int n, int vel, int rate) {
    if (track < 0 || track >= ENG_TRACKS) return;
    e->roll[track].rate = clampi(rate, 0, 96);
    e->roll[track].n = 0;
    for (int k = 0; k < n && e->roll[track].n < ENG_STEP_NOTES; k++) e->roll[track].notes[e->roll[track].n++] = (int8_t)clampi(notes[k], 0, 127);
    if (!e->roll[track].n) e->roll[track].notes[e->roll[track].n++] = 0;
    e->roll[track].note = e->roll[track].notes[0];
    e->roll[track].vel = clampi(vel, 1, 127);
    e->roll[track].free = 0;
    if (e->roll[track].rate && !e->playing) roll_hit(e, track, 0);   /* stopped: from the moment you press */
}
void eng_roll_vel(engine_t *e, int track, int vel) {
    if (track >= 0 && track < ENG_TRACKS) e->roll[track].vel = clampi(vel, 1, 127);
}

void eng_set_fill(engine_t *e, int on) { e->fill = on ? 1 : 0; }

void eng_set_lfo(engine_t *e, int track, int on, int shape, int dest, int depth, int sync, int rate, int retrig, int uni, int cc, int cc_ch, int cc_base) {
    if (track < 0 || track >= ENG_TRACKS) return;
    lfo_t *l = &e->lfo[track];
    e->mot_saved[track] &= (uint16_t)~((1u << ENG_MOT_LDEP) | (1u << ENG_MOT_LRATE));
    l->on = on ? 1 : 0;
    l->shape = clampi(shape, 0, LFO_SHAPES - 1);
    l->dest = clampi(dest, 0, LFO_DESTS - 1);
    l->depth = clampi(depth, -100, 100);
    l->sync = sync ? 1 : 0;
    l->rate = sync ? clampi(rate, 1, 96 * 64) : clampi(rate, 50, 30000);
    l->retrig = clampi(retrig, 0, 2);
    l->uni = uni ? 1 : 0;
    const int ch = cc_ch < 0 ? -1 : clampi(cc_ch, 0, 15);
    if (clampi(cc, 0, 127) != l->cc || ch != l->cc_ch) l->cc_last = -1;   /* a new CC: send its value at once */
    l->cc = clampi(cc, 0, 127);
    l->cc_ch = ch;
    if (clampi(cc_base, 0, 127) != l->cc_base) l->cc_last = -1;
    l->cc_base = clampi(cc_base, 0, 127);
}

void eng_set_gtrans(engine_t *e, int steps) { e->gtrans = clampi(steps, -48, 48); }
void eng_set_repeat_vel(engine_t *e, int pct) { e->rep_pct = clampi(pct, 1, 100); }
void eng_set_noperf(engine_t *e, int track, int on) { if (track >= 0 && track < ENG_TRACKS) e->noperf[track] = on ? 1 : 0; }
void eng_set_ktrans(engine_t *e, int track, int semis) {
    if (track < 0 || track >= ENG_TRACKS) return;
    e->ktrans[track] = clampi(semis, -48, 48);
    e->mot_saved[track] &= (uint16_t)~(1u << ENG_MOT_TRANS);
}

static void click(engine_t *e, int accent, int countin) {
    e->click_due = accent ? 2 : 1;
    e->click_countin = countin;
    e->click_at = e->cur_offset;
}

static void on_pulse(engine_t *e) {
    e->pulse++;
    e->since_pulse = 0;
    if (e->pulse < 0) {                                  /* counting in: clicks, no steps */
        const int32_t n = e->pulse + e->countin_total;
        if (n >= 0 && n % ENG_PPQN == 0) click(e, n % (4 * ENG_PPQN) == 0, 1);
        e->apulse++;
        arp_tick(e, 0);
        return;
    }
    if (e->pulse % ENG_PPQN == 0) click(e, e->pulse % (4 * ENG_PPQN) == 0, 0);   /* a beat: the metronome's */
    e->pos = e->pulse / ENG_PULSES_16TH;  /* 1/16 count, for the UI and clock */
    e->apulse++;
    if (e->pulse == 0)                    /* Play: a pad arp running (latched / held) starts over on the downbeat, in time (user 2026-12-04) */
        for (int t = 0; t < ENG_TRACKS; t++) if (e->tracks[t].arp.live.active) e->tracks[t].arp.live.start = e->apulse;
    if (e->sw_at >= 0 && e->pulse >= e->sw_at) do_switch(e, e->pulse);
    /* Each track's position this pulse. DRIFT moves it: sliding late it can
     * hold for a pulse (not run twice), sliding early it can move two (the
     * one passed is run too, so no step is skipped). */
    int32_t want[ENG_TRACKS][2], nw[ENG_TRACKS], two = 0;
    for (int t = 0; t < ENG_TRACKS; t++) {
        const int32_t tp = e->pulse - e->tracks[t].origin - drift_pulses(e, t), last = e->last_tp[t];
        nw[t] = 1; want[t][0] = tp;
        if (tp == last || (tp < last && tp > last - 64 && drift_on(e, t))) nw[t] = 0;   /* held back: already run */
        else if (tp == last + 2 && drift_on(e, t)) { nw[t] = 2; want[t][0] = tp - 1; want[t][1] = tp; two = 1; }
        if (nw[t]) e->last_tp[t] = tp;
        else if (tp < last) want[t][0] = tp;                         /* (still waiting to get back to it) */
    }
    for (int k = 0; k < (two ? 2 : 1); k++) {
        for (int t = 0; t < ENG_TRACKS; t++) { e->cur_tp[t] = k < nw[t] ? want[t][k] : -1; e->catchup[t] = k == 0 && nw[t] == 2; }
        fire_steps(e);
        if (k == 0) { repeat_tick(e); roll_tick(e); }
        euc_tick(e);
        gen_tick(e);
        poly_tick(e);
    }
    for (int t = 0; t < ENG_TRACKS; t++) { e->cur_tp[t] = e->pulse - e->tracks[t].origin - drift_pulses(e, t); e->catchup[t] = 0; }
    arp_tick(e, 1);
}

int eng_track_step(const engine_t *e, int track) {
    if (!e->playing || e->pulse < 0 || track < 0 || track >= ENG_TRACKS) return -1;
    const eng_track_t *tr = &e->tracks[track];
    return tr->start + eng_dir_index(tr->dir, track_pos(e, tr), tr->length);
}

uint32_t eng_mute_mask(const engine_t *e) {
    uint32_t m = 0;
    for (int t = 0; t < ENG_TRACKS; t++) if (e->tracks[t].muted) m |= 1u << t;
    return m;
}

/* ---- settings ---- */

void eng_set_source(engine_t *e, int src) {
    src = src == ENG_SRC_INTERNAL ? ENG_SRC_INTERNAL : ENG_SRC_FOLLOW;
    if (src == e->src) return;
    if (e->playing) {                     /* switching source stops cleanly */
        if (e->clock_out && e->src == ENG_SRC_INTERNAL) send_realtime(e, 0xFC);
        e->playing = 0;
        eng_release_all(e);
    }
    e->src = src;
    e->pulse = -1;
    e->pos = -1;
}

void eng_set_bpm10(engine_t *e, int bpm10) { e->bpm10 = clampi(bpm10, 300, 3000); }

void eng_set_step(engine_t *e, int track, int index, int vel, int len32, int nudge,
                  int cond, int prob, int ratchet, int rvel, const int32_t *notes, int n) {
    if (track < 0 || track >= ENG_TRACKS || index < 0 || index >= ENG_MAX_STEPS) return;
    eng_step_t *s = &tgt(e, track)->steps[index];
    if (!e->bank_edit) {                       /* an INF step changed (off, shorter, other notes): its drone ends */
        int same = len32 == ENG_LEN_INF && s->len32 == ENG_LEN_INF && n == s->count;
        for (int k = 0; same && k < n; k++) same = notes[k] == s->notes[k];
        if (!same) inf_release(e, e->tracks[track].channel, index, 0);
    }
    s->vel = (uint8_t)clampi(vel, 1, 127);
    s->len32 = (uint8_t)(len32 == ENG_LEN_INF ? ENG_LEN_INF : clampi(len32, 1, ENG_LEN_MAX));
    s->nudge = (int8_t)clampi(nudge, -ENG_NUDGE_MAX, ENG_NUDGE_MAX);
    s->cond = (uint8_t)clampi(cond, 0, ENG_COND_COUNT - 1);
    s->prob = (uint8_t)clampi(prob, 1, 100);
    s->rvel = (int8_t)clampi(rvel, -100, 100);
    s->ratchet = (uint8_t)clampi(ratchet, 1, ENG_RATCHET_MAX);
    s->strum_ms = 0;                                  /* sstm follows if it strums */
    s->vcount[0] = s->vcount[1] = 0;                  /* svar follows for Mutate phrasing */
    s->count = 0;
    for (int k = 0; k < n && s->count < ENG_STEP_NOTES; k++) {
        if (notes[k] < 0 || notes[k] > 127) continue;
        s->notes[s->count++] = (int8_t)notes[k];
    }
}

void eng_set_length(engine_t *e, int track, int steps) {
    if (track < 0 || track >= ENG_TRACKS) return;
    eng_track_t *tr = tgt(e, track);
    tr->length = clampi(steps, 1, ENG_MAX_STEPS - tr->start);
}

void eng_sounding(const engine_t *e, int ch, uint32_t mask[4]) {
    mask[0] = mask[1] = mask[2] = mask[3] = 0;
    if (ch < 0) return;
    for (int i = 0; i < e->ngates; i++) {
        if (e->gates[i].ch != ch) continue;
        int n = e->gates[i].note & 127;
        mask[n >> 5] |= 1u << (n & 31);
    }
}

void eng_preview(engine_t *e, int track, int index) {
    if (track < 0 || track >= ENG_TRACKS || index < 0 || index >= ENG_MAX_STEPS) return;
    const eng_track_t *tr = &e->tracks[track];
    const eng_step_t *s = &tr->steps[index];
    if (!s->count) return;
    schedule_step(e, tr, s, samples_per_pulse(e) * tr->pps, 0, -1);
    run_pending(e, 0);
}

void eng_audition(engine_t *e, int track, int note, int vel, int on) {
    if (track < 0 || track >= ENG_TRACKS || note < 0 || note > 127) return;
    const int ch = e->tracks[track].channel;
    for (int i = 0; i < e->ngates; i++)
        if (e->gates[i].ch == ch && e->gates[i].note == note) { mo_note_off(e->out, ch, note); e->gates[i] = e->gates[--e->ngates]; break; }
    if (!on || e->ngates >= ENG_MAX_GATES) return;
    mo_note_on(e->out, ch, note, clampi(vel, 1, 127));
    if (ch >= 0 && ch < ENG_TRACKS) e->played[ch][note >> 5] |= 1u << (note & 31);
    e->gates[e->ngates++] = (eng_gate_t){ (int8_t)ch, (int8_t)note, e->sample_rate * 4, 0, 0 };
}

void eng_preview_drum(engine_t *e, int track, int lane, int index) {
    if (track < 0 || track >= ENG_TRACKS || lane < 0 || lane >= ENG_DRUM_LANES || index < 0 || index >= ENG_MAX_STEPS) return;
    const eng_track_t *tr = &e->tracks[track];
    const eng_lane_t *l = &tr->drum.lane[lane];
    const eng_hit_t *h = &l->hits[index];
    if (!h->on) return;
    eng_step_t s;
    memset(&s, 0, sizeof s);
    s.count = 1; s.notes[0] = l->note; s.vel = h->vel; s.len32 = h->len32; s.ratchet = h->ratchet; s.rvel = h->rvel; s.prob = 100;
    schedule_step(e, tr, &s, samples_per_pulse(e) * tr->pps, 0, -1);
    run_pending(e, 0);
}

/* GEARS: play sequencer `seq`'s step k once now (hold a step + Play). */
void eng_preview_poly(engine_t *e, int track, int seq, int k) {
    if (track < 0 || track >= ENG_TRACKS || seq < 0 || seq > 1 || k < 0 || k >= POLY_STEPS) return;
    const eng_track_t *tr = &e->tracks[track];
    const int note = tr->poly.notes[seq][k];
    if (note < 0) return;
    const int32_t gate = (int32_t)(samples_per_pulse(e) * ENG_PULSES_32ND * (tr->poly.len32 > 0 ? tr->poly.len32 : 1));
    const int v = tr->poly.vel_of[seq][k] ? tr->poly.vel_of[seq][k] : tr->poly.vel;
    play_note(e, tr->channel, note, v > 0 ? v : 100, gate < 1 ? 1 : gate);
}

/* Clearing an Arp track: the pads' arp notes (held / latched / stopped) go too. */
void eng_arp_clear_live(engine_t *e, int track) {
    if (track < 0 || track >= ENG_TRACKS) return;
    eng_arp_run_t *r = &e->tracks[track].arp.live;
    r->active = 0; r->n = 0; r->pend_set = 0;
    release_channel(e, e->tracks[track].channel);
}

/* The pads' arp's velocity (VELO while latched). */
void eng_set_arp_evol(engine_t *e, int track, int amount, int seed, int drift) {
    if (track < 0 || track >= ENG_TRACKS) return;
    eng_arp_t *a = &tgt(e, track)->arp;
    a->evo = clampi(amount, 0, 100);
    a->evo_seed = seed;
    a->evo_drift = clampi(drift, 0, 100);
}
void eng_set_arp_shiz(engine_t *e, int track, int amount, int seed) {
    if (track < 0 || track >= ENG_TRACKS) return;
    eng_arp_t *a = &tgt(e, track)->arp;
    a->shiz = clampi(amount, 0, 100);
    a->shiz_seed = seed;
}
void eng_set_arp_live_vel(engine_t *e, int track, int vel) {
    if (track < 0 || track >= ENG_TRACKS) return;
    e->tracks[track].arp.live.vel = clampi(vel, 1, 127);
}

void eng_set_arp_shift(engine_t *e, int track, int deg) {
    if (track < 0 || track >= ENG_TRACKS) return;
    e->tracks[track].arp.live_shift = clampi(deg, -48, 48);
}

void eng_set_dir(engine_t *e, int track, int dir) {
    if (track < 0 || track >= ENG_TRACKS) return;
    tgt(e, track)->dir = clampi(dir, ENG_DIR_FWD, ENG_DIR_PONG);
}

void eng_set_swing(engine_t *e, int pct) { e->swing = clampi(pct, 50, 75); }
void eng_set_groove(engine_t *e, int on, int amount, int len, int mel) {
    e->groove.on = on ? 1 : 0;
    e->groove.mel = mel ? 1 : 0;
    e->groove.amount = clampi(amount, 0, 100);
    e->groove.len = clampi(len, 1, ENG_GROOVE_LEN);
}
void eng_set_groove_nud(engine_t *e, int from, const int32_t *v, int n) {
    for (int i = 0; i < n; i++) if (from + i >= 0 && from + i < ENG_GROOVE_LEN) e->groove.nud[from + i] = (int8_t)clampi(v[i], -ENG_NUDGE_MAX, ENG_NUDGE_MAX);
}
void eng_set_groove_vel(engine_t *e, int from, const int32_t *v, int n) {
    for (int i = 0; i < n; i++) if (from + i >= 0 && from + i < ENG_GROOVE_LEN) e->groove.vel[from + i] = (int8_t)clampi(v[i], -127, 127);
}

void eng_set_mut_mode(engine_t *e, int mode) { e->mut_mode = clampi(mode, 0, 2); }

void eng_set_step_variant(engine_t *e, int track, int index, int v, const int32_t *notes, int n) {
    if (track < 0 || track >= ENG_TRACKS || index < 0 || index >= ENG_MAX_STEPS || v < 0 || v > 1) return;
    eng_step_t *s = &tgt(e, track)->steps[index];
    int c = 0;
    for (int k = 0; k < n && c < ENG_STEP_NOTES; k++)
        if (notes[k] >= 0 && notes[k] <= 127) s->vnotes[v][c++] = (int8_t)notes[k];
    s->vcount[v] = (uint8_t)c;
}

void eng_set_step_strum(engine_t *e, int track, int index, int ms) {
    if (track < 0 || track >= ENG_TRACKS || index < 0 || index >= ENG_MAX_STEPS) return;
    tgt(e, track)->steps[index].strum_ms = (uint16_t)clampi(ms, 0, 500);
}

void eng_set_speed(engine_t *e, int track, int pps) {
    if (track < 0 || track >= ENG_TRACKS) return;
    tgt(e, track)->pps = clampi(pps, 1, 96);   /* 1 = 1/64T */
}

void eng_set_loop(engine_t *e, int track, int start, int length) {
    if (track < 0 || track >= ENG_TRACKS) return;
    eng_track_t *tr = tgt(e, track);
    tr->start = clampi(start, 0, ENG_MAX_STEPS - 1);
    tr->length = clampi(length, 1, ENG_MAX_STEPS - tr->start);
    if (!e->bank_edit) inf_release(e, e->tracks[track].channel, tr->start, tr->length);   /* INF steps left outside the loop: stop */
}

void eng_set_step_arp(engine_t *e, int track, int index, int aptn, int arng) {
    if (track < 0 || track >= ENG_TRACKS || index < 0 || index >= ENG_MAX_STEPS) return;
    tgt(e, track)->steps[index].aptn = (uint8_t)clampi(aptn, 0, ARP_PATTERNS);
    tgt(e, track)->steps[index].arng = (uint8_t)clampi(arng, 0, ARP_MAX_RANGE);
}

void eng_set_arp(engine_t *e, int track, int on, int ptrn, int spd, int range, int dist, int steps, int gate) {
    if (track < 0 || track >= ENG_TRACKS) return;
    eng_arp_t *a = &tgt(e, track)->arp;
    if (a->on && !on && !e->bank_edit) {                   /* leaving Arp: stop its runs and sounding notes */
        a->step.active = a->live.active = 0;
        a->live.n = 0; a->live.pend_set = 0; a->held = 0;
        release_channel(e, e->tracks[track].channel);
    }
    a->on = on ? 1 : 0;
    a->ptrn = clampi(ptrn, 0, ARP_PATTERNS - 1);
    a->spd = clampi(spd, 1, 96);
    a->range = clampi(range, 1, ARP_MAX_RANGE);
    a->dist = clampi(dist, -12, 12);
    a->steps = clampi(steps, 1, 16);
    a->gate = clampi(gate, 5, 100);
    a->live.ptrn = a->ptrn; a->live.range = a->range;
}

void eng_set_latch(engine_t *e, int track, int on) {
    if (track < 0 || track >= ENG_TRACKS) return;
    eng_arp_t *a = &tgt(e, track)->arp;
    a->latch = on ? 1 : 0;
    if (e->bank_edit) return;
    /* Latch is the pads' arp's play / stop (user, 2026-11-28): off (nothing
     * held) stops it but keeps its notes; on starts them again. No notes:
     * nothing starts. */
    if (!a->latch && a->held == 0) a->live.active = 0;
    if (a->latch && a->live.n > 0 && !a->live.active) { a->live.active = 1; a->live.start = e->apulse + 1; }
}

void eng_arp_press(engine_t *e, int track, int note, int vel) {
    if (track < 0 || track >= ENG_TRACKS || note < 0 || note > 127) return;
    eng_arp_t *a = &e->tracks[track].arp;
    eng_arp_run_t *r = &a->live;
    if (a->held == 0) { r->n = 0; r->pend_set = 0; }   /* a new chord replaces what was held or latched */
    a->held++;
    for (int k = 0; k < r->n; k++) if (r->notes[k] == note) return;
    if (r->n < ARP_MAX_NOTES) r->notes[r->n++] = (int8_t)note;
    r->vel = vel;
    r->ptrn = a->ptrn; r->range = a->range; r->len = -1;
    if (!r->active) { r->active = 1; r->start = e->apulse + 1; r->rng = e->rng ^ (uint32_t)note; }
}

/* Shift + pad: add `note` to the pads' arp (held or latched) without starting
 * a new chord; if it's in already, take it out. */
void eng_arp_toggle(engine_t *e, int track, int note, int vel) {
    if (track < 0 || track >= ENG_TRACKS || note < 0 || note > 127) return;
    eng_arp_t *a = &e->tracks[track].arp;
    eng_arp_run_t *r = &a->live;
    /* playing: the edit waits for the next round (pend); stopped: now */
    const int playing = r->active && r->n > 0;
    int8_t *set = playing ? r->pend : r->notes;
    int32_t *n = playing ? &r->pend_n : &r->n;
    if (playing && !r->pend_set) { memcpy(r->pend, r->notes, sizeof r->pend); r->pend_n = r->n; r->pend_set = 1; }
    for (int k = 0; k < *n; k++) {
        if (set[k] != note) continue;
        for (int m = k + 1; m < *n; m++) set[m - 1] = set[m];
        (*n)--;
        if (!playing && *n == 0) r->active = 0;
        return;
    }
    if (*n >= ARP_MAX_NOTES) return;
    if (!playing && r->n == 0) { r->vel = vel; r->ptrn = a->ptrn; r->range = a->range; r->len = -1; r->rng = e->rng ^ (uint32_t)note; }
    set[(*n)++] = (int8_t)note;
    /* unlatched with nothing held, it only edits the (stopped) notes */
    if (!playing && !r->active && (a->latch || a->held)) { r->active = 1; r->start = e->apulse + 1; }
}

void eng_arp_release(engine_t *e, int track, int note) {
    if (track < 0 || track >= ENG_TRACKS) return;
    eng_arp_t *a = &e->tracks[track].arp;
    if (a->held > 0) a->held--;
    if (a->latch) return;                 /* latched: the notes stay */
    eng_arp_run_t *r = &a->live;
    for (int k = 0; k < r->n; k++) {
        if (r->notes[k] != note) continue;
        for (int m = k + 1; m < r->n; m++) r->notes[m - 1] = r->notes[m];
        r->n--;
        break;
    }
    if (r->n == 0) r->active = 0;
}

void eng_set_scale(engine_t *e, int root, int mask) {
    e->root = ((root % 12) + 12) % 12;
    e->scale_mask = (uint16_t)(mask & 0xFFF);
}

void eng_set_mute(engine_t *e, int track, int muted) {
    if (track < 0 || track >= ENG_TRACKS) return;
    e->tracks[track].muted = muted ? 1 : 0;
    if (muted) release_channel(e, e->tracks[track].channel);   /* silence it now, not at the gate end */
}

/* ---- transport ---- */

static void start(engine_t *e) {
    e->playing = 1;
    e->sweep_in[0] = e->sweep_in[1] = -1;   /* playing again: the next Stop sweeps */
    e->pulse = -1;
    e->pos = -1;
    e->npending = 0;
    for (int t = 0; t < ENG_TRACKS; t++) { e->tracks[t].pre = 0; e->tracks[t].fresh = 1; e->tracks[t].origin = 0; }
    for (int t = 0; t < ENG_TRACKS; t++) e->rep[t].start = -e->rep[t].rate;   /* a repeat still held: on the downbeat */
    for (int t = 0; t < ENG_TRACKS; t++) if (e->lfo[t].retrig == LFO_RT_PLAY) lfo_restart(&e->lfo[t]);
    for (int t = 0; t < ENG_TRACKS; t++) { e->drift[t] = 0; e->last_tp[t] = -100; }   /* DRIFT: every track starts in line */
}

static void stop(engine_t *e) {
    if (e->sw_at >= 0) do_switch(e, 0);   /* a waiting switch: the new patterns are ready for the next start */
    e->playing = 0;
    e->pos = -1;
    motion_restore(e);                    /* what motion replaced: the live values again */
    for (int t = 0; t < ENG_TRACKS; t++) e->tracks[t].arp.step.active = 0;   /* live pad arps keep going */
    eng_release_all(e);
    e->sweep_in[0] = e->sample_rate * 3 / 100;           /* ~30 ms */
    e->sweep_in[1] = e->sample_rate / 4;                 /* ~250 ms */
}

/* The stop sweep: a note-off for every note played since the last sweep,
 * except ones sounding now (a live pad arp keeps playing when stopped). */
static void sweep(engine_t *e, int last) {
    for (int ch = 0; ch < ENG_TRACKS; ch++)
        for (int w = 0; w < 4; w++) {
            uint32_t bits = e->played[ch][w];
            while (bits) {
                const int b = __builtin_ctz(bits);
                bits &= bits - 1;
                const int note = w * 32 + b;
                int held = 0;
                for (int i = 0; i < e->ngates; i++) if (e->gates[i].ch == ch && e->gates[i].note == note) held = 1;
                if (!held) mo_force_off(e->out, ch, note);
            }
            if (last) e->played[ch][w] = 0;
        }
}

double eng_now_pulses(const engine_t *e) {
    if (!e->playing) return ENG_STOPPED;
    const double spp = samples_per_pulse(e);
    double frac = (e->src == ENG_SRC_INTERNAL ? e->phase : (double)e->since_pulse) / spp;
    if (frac < 0.0) frac = 0.0;
    if (frac > 0.999) frac = 0.999;
    return e->pulse + frac;
}

double eng_clock_pulses(const engine_t *e) {
    const double spp = samples_per_pulse(e);
    double frac;
    if (e->playing) frac = (e->src == ENG_SRC_INTERNAL ? e->phase : (double)e->since_pulse) / spp;
    else frac = e->free_phase / spp;
    if (frac < 0.0) frac = 0.0;
    if (frac > 0.999) frac = 0.999;
    return (double)e->apulse + frac;
}

void eng_rec_place(const engine_t *e, int t, double p, int *step, int *nudge) {
    const eng_track_t *tr = &e->tracks[clampi(t, 0, ENG_TRACKS - 1)];
    const double x = (p - tr->origin) / (tr->pps > 0 ? tr->pps : ENG_PULSES_16TH);
    const int32_t k = (int32_t)floor(x + 0.5);           /* the nearest step */
    *nudge = clampi((int)lround((x - k) * 24.0), -12, 12);
    *step = tr->start + eng_dir_index(tr->dir, k, tr->length);
}

int32_t eng_counting(const engine_t *e) {
    if (e->playing && e->pulse < 0 && e->countin_total > 0) return -e->pulse;
    return e->countin_arm ? e->countin_arm : 0;
}

static void begin_count_in(engine_t *e, int32_t total) {
    e->countin_total = total;
    e->pulse = -1 - total;                   /* the first pulse is the first click */
    e->pos = -1;
}

void eng_count_in(engine_t *e, int bars) {
    if (bars <= 0) {
        e->countin_arm = 0;
        if (e->src == ENG_SRC_INTERNAL && e->playing && e->pulse < 0) eng_play(e, 0);
        return;
    }
    const int32_t total = bars * 4 * ENG_PPQN;
    if (e->src == ENG_SRC_INTERNAL) {
        if (e->playing) return;
        eng_play(e, 1);
        begin_count_in(e, total);
    } else {
        e->countin_arm = total;                  /* on Move's next Start */
    }
}

void eng_play(engine_t *e, int on) {
    if (e->src != ENG_SRC_INTERNAL) return;
    if (on && !e->playing) {
        start(e);
        e->phase = samples_per_pulse(e);  /* first pulse (the downbeat) fires this block */
        if (e->clock_out) send_realtime(e, 0xFA);
    } else if (!on && e->playing) {
        stop(e);
        if (e->clock_out) send_realtime(e, 0xFC);
    }
}

void eng_realtime(engine_t *e, uint8_t byte) {
    if (e->src != ENG_SRC_FOLLOW) return;
    switch (byte) {
    case 0xFA:
        start(e);
        e->clk_n = -1;                                   /* the first interval is not a full one */
        if (e->countin_arm) { begin_count_in(e, e->countin_arm); e->countin_arm = 0; }
        break;
    case 0xFB: e->playing = 1; break;
    case 0xFC: stop(e); break;
    case 0xF8:
        if (e->playing) {
            /* Move's tempo from its clock: a beat's worth of pulse intervals */
            if (e->clk_n >= 0) {
                e->clk_acc += e->since_pulse;
                if (++e->clk_n == ENG_PPQN) {
                    const float bpm = e->clk_acc > 0 ? 60.0f * (float)e->sample_rate / (float)e->clk_acc : 0.0f;
                    if (bpm > 20.0f && bpm < 400.0f) e->clock_bpm = e->clock_bpm > 0 ? 0.5f * (e->clock_bpm + bpm) : bpm;
                    e->clk_n = 0; e->clk_acc = 0;
                }
            } else { e->clk_n = 0; e->clk_acc = 0; }
            on_pulse(e);
            run_pending(e, 0);
        }
        break;
    default: return;
    }
    if (e->clock_out) send_realtime(e, byte);   /* pass Move's clock through */
}

void eng_join(engine_t *e, int32_t pulse) {
    if (e->src != ENG_SRC_FOLLOW || e->playing) return;
    e->playing = 1;
    e->npending = 0;
    for (int t = 0; t < ENG_TRACKS; t++) e->tracks[t].fresh = 1;
    e->pulse = pulse < -1 ? -1 : pulse;
    e->pos = e->pulse >= 0 ? e->pulse / ENG_PULSES_16TH : -1;
}

void eng_block(engine_t *e, int frames, float host_bpm) {
    e->host_bpm = host_bpm;
    e->cur_offset = 0;           /* what fires outside a pulse (gates, pending) is at the block's start */
    if (!e->playing) for (int k = 0; k < 2; k++) {
        if (e->sweep_in[k] < 0) continue;
        e->sweep_in[k] -= frames;
        if (e->sweep_in[k] < 0) sweep(e, k == 1);
    }
    /* Note-offs due this block go first, so a retriggered note gets a clean pair. */
    age_gates(e, frames);
    /* Nudged notes queued in earlier blocks count down a block, and start if due. */
    run_pending(e, frames);
    roll_free(e, frames);
    if (e->src == ENG_SRC_INTERNAL && e->playing) {
        double spp = samples_per_pulse(e);
        e->phase += frames;
        while (e->phase >= spp) {
            e->phase -= spp;
            e->cur_offset = clampi(frames - (int)e->phase, 0, frames - 1);
            if (e->clock_out) send_realtime(e, 0xF8);
            on_pulse(e);
        }
        e->cur_offset = 0;
    }
    /* Stopped: the arp clock runs free at the tempo, so pads still arpeggiate;
     * a count-in clicks on it, then starts the transport on the downbeat. */
    if (!e->playing) {
        double spp = samples_per_pulse(e);
        e->free_phase += frames;
        while (e->free_phase >= spp) {
            e->free_phase -= spp;
            e->apulse++;
            arp_tick(e, 0);
        }
        e->cur_offset = 0;
    } else {
        e->free_phase = 0;
    }
    if (e->src == ENG_SRC_FOLLOW && e->playing) e->since_pulse += frames;
    /* LFOs: their phase moves on whether playing or not */
    {
        const double spp = samples_per_pulse(e);
        for (int t = 0; t < ENG_TRACKS; t++) {
            lfo_t *l = &e->lfo[t];
            const double cyc = l->sync ? spp * (l->rate > 0 ? l->rate : 96) : (double)e->sample_rate * (l->rate > 0 ? l->rate : 1000) / 1000.0;
            const double cycles = cyc > 0 ? frames / cyc : 0;
            lfo_advance(l, cycles);
            /* CC: sent on the track's channel when its value moves, at most every 5 ms */
            if (l->on && l->dest == LFO_CC) {
                l->cc_wait -= frames;
                const int v = lfo_cc_value(l);
                if (v != l->cc_last && l->cc_wait <= 0) { if (l->cc_ch >= 0) mo_cc_on(e->out, t, l->cc_ch, l->cc, v); else mo_cc(e->out, t, l->cc, v); eng_pass_cc(e, t, l->cc, l->cc_ch, v); l->cc_last = v; l->cc_wait = e->sample_rate / 200; }
            } else l->cc_last = -1;
            /* The track's timing, at most half a pulse a pulse (so a step is
             * never skipped or played twice). WOBBLE: the LFO moves it, depth
             * 100% = up to a step from its place (bipolar: both ways; unipolar:
             * one way and back). DRIFT: it slides away for good, depth% of a
             * step per cycle. Off: back in line. */
            if (!drift_on(e, t)) e->drift[t] = 0;
            else if (e->playing && e->pulse >= 0) {
                const double step = e->tracks[t].pps > 0 ? e->tracks[t].pps : ENG_PULSES_16TH;
                double d = l->dest == LFO_DRIFT ? cycles * step * l->depth / 100.0
                                                : (double)lfo_now(l) * step - e->drift[t];
                const double lim = 0.5 * frames / (spp > 0 ? spp : 1);
                if (d > lim) d = lim; else if (d < -lim) d = -lim;
                e->drift[t] += d;
            }
        }
    }
    if (e->playing) motion_glide(e, frames);
    /* Anything just queued with no delay (un-nudged notes) starts this block. */
    run_pending(e, 0);
    e->cur_offset = 0;           /* and between blocks (pads played live): the next block's start */
}

/* ---- pattern switching ---- */

void eng_bank_edit(engine_t *e, int on) {
    e->bank_edit = on ? 1 : 0;
    if (on) e->sw_at = -1;                /* its bank is being rewritten */
}

void eng_bank_clear(engine_t *e, int track) {
    if (track < 0 || track >= ENG_TRACKS) return;
    track_defaults(&e->bank[track], track);
}

/* Swap the waiting tracks in at pulse `at`; what belongs to the track, not
 * the pattern (channel, mute, the pads' live arp) stays. */
static void do_switch(engine_t *e, int32_t at) {
    for (int t = 0; t < ENG_TRACKS; t++) {
        if (!(e->sw_mask & (1u << t))) continue;
        eng_track_t *tr = &e->tracks[t];
        const eng_track_t old = *tr;
        *tr = e->bank[t];
        tr->channel = old.channel;
        tr->muted = old.muted;
        tr->arp.live = old.arp.live;
        tr->arp.held = old.arp.held;
        tr->arp.step.active = 0;
        tr->pre = 0;
        tr->origin = e->sw_restart ? at : old.origin;
        if (e->sw_restart) e->last_tp[t] = -100;
        tr->fresh = e->sw_restart;
        if (e->lfo[t].retrig == LFO_RT_PATTERN) lfo_restart(&e->lfo[t]);
    }
    e->sw_done_id = e->sw_id;
    e->sw_done_pulse = e->sw_restart ? at : -1;
    e->sw_at = -1;
}

/* Pulses for one pass of track t (Euclid: its longer voice; Gen: its line). */
static int32_t cycle_pulses(const eng_track_t *tr) {
    if (tr->euc.on) {
        int32_t m = 0;
        for (int k = 0; k < 2; k++) {
            const int32_t c = (tr->euc.v[k].pps > 0 ? tr->euc.v[k].pps : ENG_PULSES_16TH) * (tr->euc.v[k].steps > 0 ? tr->euc.v[k].steps : 16);
            if (c > m) m = c;
        }
        return m;
    }
    if (tr->gen.on) return (tr->gen.pps > 0 ? tr->gen.pps : ENG_PULSES_16TH) * (tr->gen.steps > 0 ? tr->gen.steps : 16);
    if (tr->poly.on) {                                /* the full cycle, or 4 bars at most */
        const int pps = tr->poly.pps > 0 ? tr->poly.pps : ENG_PULSES_16TH;
        return (int32_t)(pps * poly_cycle_ticks(tr->poly.div, tr->poly.route, 4L * 4 * 24 / pps));
    }
    const int len = tr->length < 1 ? 1 : tr->length;
    const int turn = (tr->dir == ENG_DIR_PING || tr->dir == ENG_DIR_PONG) && len > 1 ? 2 * len - 2 : len;
    return tr->pps * turn;
}

/* The first pulse after `p` that is a multiple of `n` counted from `from`. */
static int32_t next_boundary(int32_t p, int32_t from, int32_t n) {
    if (n < 1) n = 1;
    int32_t k = p - from;
    if (k < 0) return from;
    return from + (k / n + 1) * n;
}

void eng_pattern_switch(engine_t *e, int id, uint32_t mask, int when) {
    mask &= (1u << ENG_TRACKS) - 1;
    e->sw_id = id;
    e->sw_mask = mask;
    if (!mask) { e->sw_at = -1; return; }
    e->sw_restart = when <= 1;
    if (!e->playing || e->pulse < 0 || when >= 3) { do_switch(e, e->pulse < 0 ? 0 : e->pulse); return; }
    int32_t at;
    if (when == 1) at = next_boundary(e->pulse, 0, 4 * ENG_PPQN);
    else if (when == 2) at = next_boundary(e->pulse, 0, ENG_PULSES_16TH);
    else {
        at = e->pulse + 1;
        for (int t = 0; t < ENG_TRACKS; t++) {
            if (!(mask & (1u << t))) continue;
            const eng_track_t *tr = &e->tracks[t];
            const int32_t b = next_boundary(e->pulse, tr->origin, cycle_pulses(tr));
            if (b > at) at = b;
        }
    }
    e->sw_at = at;
}
