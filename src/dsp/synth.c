#include "synth.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "moono/moono_dsp.h"

static void locks_reset(syn_voice_t *v) { for (int k = 0; k < SYN_LOCKS; k++) v->lock[k].param = -1; }

void synth_init(synth_t *s, const host_api_v1_t *host) {
    memset(s, 0, sizeof *s);
    s->api = moono_plugin_init_v2(host);
    bc_init(&s->bus, 44100.0f);
    msprings_init(&s->spr, 44100.0f);
    for (int i = 0; i < SYN_VOICES; i++) { s->v[i].lane = -1; locks_reset(&s->v[i]); }
}

void synth_free(synth_t *s) {
    for (int i = 0; i < SYN_VOICES; i++) synth_bind(s, s->v[i].lane, 0);
}

int synth_voice_of(const synth_t *s, int lane) {
    if (lane < 0) return -1;
    for (int i = 0; i < SYN_VOICES; i++) if (s->v[i].lane == lane) return i;
    return -1;
}

int synth_bind(synth_t *s, int lane, int on) {
    int i = synth_voice_of(s, lane);
    if (!on) {
        if (i >= 0) {
            void *inst = s->v[i].inst;
            s->v[i].lane = -1; s->v[i].inst = 0;
            if (inst && s->api) s->api->destroy_instance(inst);
        }
        return 1;
    }
    if (i >= 0) return 1;
    if (!s->api) return 0;
    for (i = 0; i < SYN_VOICES; i++) if (s->v[i].lane < 0) break;
    if (i == SYN_VOICES) return 0;
    void *inst = s->api->create_instance("", NULL);
    if (!inst) return 0;
    s->v[i].inst = inst;
    memset(s->v[i].sg, 0, sizeof s->v[i].sg);
    locks_reset(&s->v[i]);
    s->v[i].lane = (int16_t)lane;
    return 1;
}

void synth_event(void *ctx, int lane, int at, uint8_t st, uint8_t d1, uint8_t d2) {
    synth_t *s = ctx;
    int i = synth_voice_of(s, lane & 15);
    if (i < 0 || s->nev >= SYN_EVENTS) { s->dropped++; return; }
    syn_event_t *e = &s->ev[s->nev++];
    e->at = (int16_t)(at < 0 ? 0 : at); e->voice = (int16_t)i; e->st = st; e->d1 = d1; e->d2 = d2; e->fv = 0;
    if ((st & 0xF0) == 0x90 && d2 > 0) s->ons[lane & 15]++;
}

void synth_step(void *ctx, int lane, int idx, int at) {
    synth_t *s = ctx;
    int i = synth_voice_of(s, lane);
    if (i < 0) return;
    syn_voice_t *v = &s->v[i];
    for (int k = 0; k < SYN_LOCKS; k++) {
        syn_lock_t *l = &v->lock[k];
        if (l->param < 0) continue;
        const int has = idx >= 0 && idx < SYN_POINTS && !isnan(l->v[idx]);
        float want = has ? l->v[idx] : NAN;              /* none here: the knob's own */
        if (want == l->applied || (isnan(want) && isnan(l->applied))) continue;
        /* a step's own value (the same all through it) lands at once at its start; a recorded move
         * (points that change) glides through the knob's smoothing, as it was turned */
        int snap = !has;
        if (has && idx % SYN_SUB == 0) {
            snap = 1;
            for (int q = 1; q < SYN_SUB; q++) if (l->v[idx + q] != l->v[idx]) { snap = 0; break; }
        }
        if (s->nev >= SYN_EVENTS) { s->dropped++; continue; }
        syn_event_t *e = &s->ev[s->nev++];
        e->at = (int16_t)(at < 0 ? 0 : at); e->voice = (int16_t)i; e->st = SYN_SET; e->d1 = (uint8_t)k; e->d2 = (uint8_t)snap; e->fv = want;
        l->applied = want;
    }
}

void synth_locks(synth_t *s, int lane, const char *spec) {
    int i = synth_voice_of(s, lane);
    if (i < 0 || !spec) return;
    syn_voice_t *v = &s->v[i];
    char *p;
    int all = !strncmp(spec, "all", 3);
    long slot = all ? -1 : strtol(spec, &p, 10);
    if (!all && (p == spec || slot < 0 || slot >= SYN_LOCKS)) return;
    const char *rest = all ? spec + 3 : p;
    while (*rest == ' ') rest++;
    if (*rest == '-') {                                  /* clear: the knobs' own values back */
        for (int k = 0; k < SYN_LOCKS; k++) {
            if (!all && k != slot) continue;
            syn_lock_t *l = &v->lock[k];
            if (l->param >= 0 && !isnan(l->applied)) moono_host_lock(v->inst, l->param, NAN, 1);
            l->param = -1;
        }
        return;
    }
    if (all) return;
    char key[32]; int n = 0;
    while (*rest && *rest != ' ' && n < 31) key[n++] = *rest++;
    key[n] = 0;
    int param = moono_host_param(key);
    if (param < 0 || !v->inst) return;
    syn_lock_t *l = &v->lock[slot];
    if (l->param != param) {                             /* a new control here: the old one's own value back */
        if (l->param >= 0 && !isnan(l->applied)) moono_host_lock(v->inst, l->param, NAN, 1);
        l->base = l->applied = NAN;
        for (int k = 0; k < SYN_POINTS; k++) l->v[k] = NAN;
    }
    long first = strtol(rest, &p, 10);
    if (p == rest || first < 0) return;
    rest = p;
    for (long k = first; k < SYN_POINTS; k++) {
        while (*rest == ' ') rest++;
        if (!*rest) break;
        if (*rest == 'x') { l->v[k] = NAN; rest++; continue; }
        float x = strtof(rest, &p);
        if (p == rest) break;
        l->v[k] = x; rest = p;
    }
    l->param = (int16_t)param;
}

#define SYN_MAXF   1024

void synth_render(synth_t *s, int16_t *out, int frames) {
    int16_t tmp[2 * 128];
    float acc[2 * SYN_MAXF], one[2 * 128], spr[MSPR_TANKS][SYN_MAXF];
    if (frames > SYN_MAXF) frames = SYN_MAXF;
    memset(acc, 0, sizeof(float) * 2 * (size_t)frames);
    memset(spr, 0, sizeof spr);
    int any = 0;
    for (int i = 0; i < SYN_VOICES; i++) {
        syn_voice_t *v = &s->v[i];
        if (v->lane < 0 || !v->inst) continue;
        any = 1;
        int pos = 0;
        for (int k = 0; k <= s->nev; k++) {
            const syn_event_t *e = k < s->nev ? &s->ev[k] : 0;
            if (e && e->voice != i) continue;
            int upto = e ? (e->at > frames ? frames : e->at) : frames;
            while (pos < upto) {                       /* render up to the event's sample */
                int n = upto - pos > 128 ? 128 : upto - pos;
                s->api->render_block(v->inst, tmp, n);
                for (int j = 0; j < 2 * n; j++) acc[2 * pos + j] += one[j] = tmp[j] * (1.0f / 32768.0f);
                float *in[MSPR_TANKS] = { spr[MSPR_BIG] + pos, spr[MSPR_SML] + pos };
                int size; const float mix = moono_host_spring(v->inst, &size);
                msprings_feed(&s->spr, size, mix, v->sg, one, in, n);
                pos += n;
            }
            if (e && e->st == SYN_SET) {               /* a step's value for one of its controls */
                if (v->lock[e->d1].param >= 0) moono_host_lock(v->inst, v->lock[e->d1].param, e->fv, e->d2);   /* a step's: at once; recorded: glided; NaN: the knob's own */
                continue;
            }
            if (e) {                                   /* as from a keyboard (not Move's own knobs) */
                uint8_t msg[3] = { (uint8_t)((e->st & 0xF0) | (v->lane & 15)), e->d1, e->d2 };
                int len = (e->st & 0xF0) == 0xD0 ? 2 : 3;
                s->api->on_midi(v->inst, msg, len, MOVE_MIDI_SOURCE_EXTERNAL);
            }
        }
    }
    s->nev = 0;
    const float *in[MSPR_TANKS] = { spr[MSPR_BIG], spr[MSPR_SML] };
    if (msprings_process(&s->spr, in, acc, frames)) any = 1;   /* (rings on after the note, and after its track) */
    if (any) s->tail = BC_LA + 128;
    else if (s->tail > 0) s->tail -= frames;           /* the last voice gone: what's still in the lookahead */
    else return;
    /* The Moonos together, limited (buscomp.h): two loud ones added went past full scale and were
     * hard-clipped (user 2026-12-14: the higher one "warbled"); the first limiter's instant gain
     * drop clicked (2026-12-15). Glue and colour are each Moono's own (its FX page). */
    bc_process(&s->bus, acc, frames);
    for (int j = 0; j < 2 * frames; j++) {
        int32_t x = out[j] + (int32_t)lrintf(acc[j] * 32768.0f);
        out[j] = (int16_t)(x > 32767 ? 32767 : x < -32768 ? -32768 : x);
    }
}

int synth_set(synth_t *s, int lane, const char *key, const char *value) {
    int i = synth_voice_of(s, lane);
    if (i < 0 || !s->v[i].inst) return 0;
    s->api->set_param(s->v[i].inst, key, value);
    if (!strcmp(key, "df_kill")) {                       /* Shift + Play, silent at once: the springs too, if nothing else is in them */
        int alone = 1;
        for (int k = 0; k < SYN_VOICES; k++) if (k != i && s->v[k].lane >= 0 && (s->v[k].sg[0] > 0.0f || s->v[k].sg[1] > 0.0f)) alone = 0;
        if (alone) msprings_kill(&s->spr);
    }
    /* the knob turned (or a whole sound loaded): the plugin dropped that step value, so the next
     * step's is sent again */
    syn_voice_t *v = &s->v[i];
    int whole = !strcmp(key, "state") || !strcmp(key, "preset"), param = whole ? -1 : moono_host_param(key);
    for (int k = 0; k < SYN_LOCKS; k++) {
        syn_lock_t *l = &v->lock[k];
        if (l->param < 0 || (!whole && l->param != param)) continue;
        l->applied = NAN;
    }
    return 1;
}

int synth_get(synth_t *s, int lane, const char *key, char *buf, int n) {
    int i = synth_voice_of(s, lane);
    if (i < 0 || !s->v[i].inst) return -1;
    int cc, v;
    if (sscanf(key, "cc:%d:%d", &cc, &v) == 2) return moono_host_cc(cc, v, buf, n);   /* Moono's CC map */
    return s->api->get_param(s->v[i].inst, key, buf, n);
}
