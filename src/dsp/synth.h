/*
 * seque's built-in synth: Moono, played directly by the tracks routed to it (MO_ROUTE_SYNTH):
 * no MIDI out, no slot, no Move in between. Each such track is one instance of Moono's own slot
 * plugin (src/dsp/moono_host.c), so its presets, macros, saved sound and the get/set keys its
 * screen speaks are the slot synth's; the screen (lib/moono_*.mjs) reaches it with "mno:<track>:<key>".
 *
 * Events arrive from midi_out with the sample offset in the block where the engine fired them; a
 * voice renders up to each event's sample, takes it, and carries on, so a step lands on its sample.
 * CCs go through Moono's CC map, so seque's MOONO device names the CC knobs and the LFO's CC.
 *
 * Up to SYN_VOICES tracks at once (each is a whole Moono: ~4-5 % CPU at High quality).
 */
#ifndef SEQUE_SYNTH_H
#define SEQUE_SYNTH_H

#include <stdint.h>
#include "plugin_api_v1.h"
#include "buscomp.h"
#include "moono/moono_spring.h"

#define SYN_VOICES 2               /* measured on the Move (Cortex-A72): 2.9 % of a block each at Normal, 5.2 % at High;
                                    * 4 would fit (~21 % at High), kept at 2 to be safe (user 2026-12-12) */
#define SYN_EVENTS 512
#define SYN_LOCKS  16             /* Moono controls with per-step values, a track */
#define SYN_STEPS  128            /* = ENG_MAX_STEPS */
#define SYN_SUB    6              /* points a step (= ENG_SUB): recorded knob moves, one a 1/16's pulse */
#define SYN_POINTS (SYN_STEPS * SYN_SUB)

/* A control's values by step (NaN = none: the knob's own), in engine units (a macro knob's: panel).
 * applied: what this lock last gave the plugin, NaN = nothing (the sound as set plays) */
typedef struct { int16_t param; float base, applied; float v[SYN_POINTS]; } syn_lock_t;   /* v: per point (step * SYN_SUB + sub), NaN = none */
typedef struct { int16_t lane; void *inst; syn_lock_t lock[SYN_LOCKS]; float sg[MSPR_TANKS]; } syn_voice_t;   /* sg: its levels into the springs, gliding */
#define SYN_SET 0xFF              /* an event that sets lock d1's control to fv */
typedef struct { int16_t at, voice; uint8_t st, d1, d2; float fv; } syn_event_t;

typedef struct {
    plugin_api_v2_t *api;         /* Moono's plugin, built in */
    syn_voice_t v[SYN_VOICES];
    syn_event_t ev[SYN_EVENTS];
    int nev;
    uint32_t dropped;             /* events with no voice or no room */
    uint32_t ons[16];             /* note-ons delivered, a lane (tests, diagnostics) */
    buscomp_t bus;                /* the Moonos' bus: a lookahead limiter (buscomp.h) */
    msprings_t spr;               /* the spring reverb both synths send into (user 2026-12-19), before the limiter */
    int tail;                     /* samples the bus still has to give after the last voice went */
} synth_t;

plugin_api_v2_t *moono_plugin_init_v2(const host_api_v1_t *host);
/* moono_host.c: a track's engine, and a control key's engine parameter (-1: not per step) */
void *moono_host_engine_v(void *inst);
int moono_host_multi(void *inst);                 /* Voice Duo / Para */
int moono_host_dfam(void *inst);                  /* on the DFAM engine */
void moono_host_mute(void *inst, int on);         /* its track muted (a DFAM plays itself) */
float moono_host_spring(void *inst, int *type);   /* how much it sends into the springs, and which (MSPR_BIG / MSPR_SML) */
int moono_host_param(const char *key);            /* (MP_COUNT + i: macro i's knob) */
void moono_host_lock(void *inst, int param, float v, int snap);   /* NaN: back to the sound as set */
int moono_host_cc(int cc, int v, char *buf, int n);

void synth_init(synth_t *s, const host_api_v1_t *host);
void synth_free(synth_t *s);
/* Track `lane` plays Moono (on: a new instance, its default sound) or stops (off: freed). 0 if none free. */
int  synth_bind(synth_t *s, int lane, int on);
int  synth_voice_of(const synth_t *s, int lane);
/* A channel message for track `lane`, `at` samples into the coming block (midi_out's hook). */
void synth_event(void *ctx, int lane, int at, uint8_t st, uint8_t d1, uint8_t d2);
/* Render the block: every bound voice, its events at their samples, added into out (stereo). */
void synth_render(synth_t *s, int16_t *out_lr, int frames);
/* The engine's step hook: track `lane`'s step idx has come round `at` samples into the block
 * (idx -1 = Stop): its per-step values, or the knobs' own. */
void synth_step(void *ctx, int lane, int idx, int at);
/* Per-step values (the "mnl:<track>" key): "<slot> <key> <first> v v ..." (v: engine units, x =
 * none), "<slot> -" clears a slot, "all -" all of them. */
void synth_locks(synth_t *s, int lane, const char *spec);
/* Moono's own keys, for a track's instance ("cutoff", "preset", "state", "ui_pages"...) */
int  synth_set(synth_t *s, int lane, const char *key, const char *value);
int  synth_get(synth_t *s, int lane, const char *key, char *buf, int n);

#endif
