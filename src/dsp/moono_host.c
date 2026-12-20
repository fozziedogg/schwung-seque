/*
 * Moono's slot plugin (moono/src/plugin.c, copied in by scripts/sync_moono.sh), built into
 * seque's DSP under another name: each MOONO track is one instance of it, so its presets,
 * macros, saved sound, CC map and the get/set keys its own screen speaks all come along unchanged.
 */
#define _POSIX_C_SOURCE 200809L       /* clock_gettime (its CPU meter) under -std=c11 */
#define move_plugin_init_v2 moono_plugin_init_v2
#include "moono/moono_plugin.inc"

/* For seque's per-step values (synth.c): a track's engine, and a control's engine parameter. */
void *moono_host_engine_v(void *inst) { return inst ? (void *)&((inst_t *)inst)->m : 0; }
/* It plays more than one note (Voice Duo / Para): seque's engine then lets its notes overlap */
int moono_host_multi(void *inst) { return inst && moono_get(&((inst_t *)inst)->m, MP_VOICE) >= 0.5f; }
/* It's a DFAM: its own sequencer plays it, not seque's */
int moono_host_dfam(void *inst) { return inst && ((inst_t *)inst)->engine; }
/* The track muted: a DFAM's own sequencer goes quiet too */
void moono_host_mute(void *inst, int on) { if (inst) dfam_hush(&((inst_t *)inst)->df, on); }
/* What it sends into the shared springs (synth.c), a step's own value included */
float moono_host_spring(void *inst, int *type) {
    if (!inst) { *type = 0; return 0.0f; }
    const float *p = ((inst_t *)inst)->m.p;
    *type = p[MP_SPR_TYPE] >= 0.5f;
    return p[MP_SPR_MIX];
}
/* A CC value as Moono's CC map takes it: "<key> <engine value>" (an old CC lane made automation) */
int moono_host_cc(int cc, int v, char *buf, int n) {
    const moono_cc_t *c = moono_cc_find(cc);
    if (!c || c->kind == MOONO_CC_QUALITY) return -1;
    return snprintf(buf, n, "%s %.5f", c->key, moono_cc_value(c, v));
}
/* A step's value for a control or a macro knob (NaN: none, the sound as set): Moono's plugin
 * keeps it over the sound, under the delta macros, out of what it saves. */
void moono_host_lock(void *inst, int param, float v, int snap) { if (inst) plugin_lock((inst_t *)inst, param, v, snap); }
int moono_host_param(const char *key) {
    if (key && macro_v_index(key) >= 0) return MP_COUNT + macro_v_index(key);   /* a macro's knob */
    const panel_t *pp = key ? panel_find(key) : 0;
    if (!pp || pp->id < 0 || pp->kind == K_READOUT || pp->kind == K_QUALITY) return -1;   /* (Quality: not per step) */
    return pp->id;
}
