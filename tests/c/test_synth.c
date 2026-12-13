/* seque's built-in Moono: the MOONO route, notes at their sample, CCs, stop, voice limit. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include "midi_out.h"
#include "synth.h"
#include "moono/moono_dsp.h"

static int fails = 0;
#define CHECK(c, ...) do { if (!(c)) { printf("FAIL: "); printf(__VA_ARGS__); printf("\n"); fails++; } } while (0)

static int usb_sent = 0;
static int usb(const uint8_t *p, int len) { (void)p; (void)len; usb_sent++; return 1; }

static synth_t syn;
static midi_out_t out;
static int32_t at = 0;

static int peak(const int16_t *b, int from, int to) {
    int p = 0;
    for (int i = from; i < to; i++) { int a = abs(b[2 * i]); if (a > p) p = a; }
    return p;
}

int main(void) {
    synth_init(&syn, NULL);
    mo_init(&out, usb);
    mo_set_synth(&out, synth_event, &syn, &at);

    CHECK(synth_bind(&syn, 2, 1), "a voice for track 3");
    mo_set_route(&out, 2, MO_ROUTE_SYNTH);
    int16_t b[256];

    /* silent until a note */
    memset(b, 0, sizeof b); synth_render(&syn, b, 128);
    CHECK(peak(b, 0, 128) == 0, "silent before a note (%d)", peak(b, 0, 128));

    /* a note 64 samples into the block: nothing before it, sound after */
    at = 64; mo_note_on(&out, 2, 48, 100); at = 0;
    memset(b, 0, sizeof b); synth_render(&syn, b, 128);
    CHECK(peak(b, 0, 64) == 0, "nothing before the note's sample (%d)", peak(b, 0, 64));
    int16_t big[2 * 128];
    int loud = 0;
    for (int k = 0; k < 40; k++) { memset(big, 0, sizeof big); synth_render(&syn, big, 128); int p = peak(big, 0, 128); if (p > loud) loud = p; }
    CHECK(loud > 1000, "the note sounds (peak %d)", loud);
    mo_pump(&out);
    CHECK(usb_sent == 0, "nothing went to USB (%d)", usb_sent);

    /* CC 14 = Moono's cutoff */
    mo_cc(&out, 2, 14, 0);
    synth_render(&syn, b, 128);
    char buf[64];
    synth_get(&syn, 2, "cutoff", buf, sizeof buf);
    CHECK(atof(buf) < 0.01, "CC 14 = 0 closes the cutoff (%s)", buf);
    mo_cc(&out, 2, 14, 127);
    synth_render(&syn, b, 128);

    /* another track's note doesn't reach it */
    mo_note_on(&out, 5, 60, 100);
    mo_pump(&out);
    CHECK(usb_sent > 0, "track 6 still goes to USB");

    /* stop: all notes off releases it to silence */
    mo_all_notes_off(&out);
    int tail = 0;
    for (int k = 0; k < 400; k++) { memset(big, 0, sizeof big); synth_render(&syn, big, 128); tail = peak(big, 0, 128); }
    CHECK(tail < 50, "silent after all notes off (%d)", tail);

    /* SYN_VOICES voices: one more track is refused */
    for (int t = 0; t < SYN_VOICES - 1; t++) CHECK(synth_bind(&syn, 7 + 3 * t, 1), "voice %d", t + 2);
    CHECK(!synth_bind(&syn, 9, 1), "one more refused");
    CHECK(synth_bind(&syn, 7, 0) && synth_bind(&syn, 9, 1), "freed, then taken");
    for (int t = 1; t < SYN_VOICES - 1; t++) synth_bind(&syn, 7 + 3 * t, 0);
    CHECK(syn.dropped == 0, "no events dropped (%u)", syn.dropped);

    /* its screen's keys: Moono's own (set, read back, a preset, the saved sound) */
    CHECK(synth_set(&syn, 9, "cutoff", "3.5"), "set by key");
    synth_get(&syn, 9, "cutoff", buf, sizeof buf);
    CHECK(atof(buf) > 3.49 && atof(buf) < 3.51, "cutoff 3.5 read back (%s)", buf);
    synth_set(&syn, 9, "preset", "1");
    synth_get(&syn, 9, "preset_name", buf, sizeof buf);
    CHECK(buf[0] != 0, "a preset by name (%s)", buf);
    static char st[4096];
    CHECK(synth_get(&syn, 9, "state", st, sizeof st) > 0 && strstr(st, "moono="), "its sound as a state string");
    CHECK(synth_get(&syn, 4, "cutoff", buf, sizeof buf) < 0, "no Moono on track 5");

    /* per-step values: step 3 has cutoff 0.1 (engine), the rest the knob's own (3.5 = 0.35) */
    synth_set(&syn, 9, "cutoff", "3.5");
    synth_locks(&syn, 9, "0 cutoff 12 0.1 0.1 0.1 0.1 0.1 0.1");   /* step 3's points (SYN_SUB a step) */
    synth_step(&syn, 9, 12, 10);
    synth_render(&syn, b, 128);
    synth_get(&syn, 9, "cutoff", buf, sizeof buf);
    CHECK(fabs(atof(buf) - 1.0) < 0.01, "step 3: its cutoff (%s)", buf);
    {   /* at once: no knob glide (a sequenced step's filter doesn't ramp open) */
        moono_t *mm = moono_host_engine_v(syn.v[synth_voice_of(&syn, 9)].inst);
        CHECK(mm && fabsf(mm->s_cut - 0.1f) < 0.001f, "step 3's cutoff landed at once (%.3f)", mm ? mm->s_cut : -1.0f);
    }
    synth_step(&syn, 9, 18, 0);
    synth_render(&syn, b, 128);
    synth_get(&syn, 9, "cutoff", buf, sizeof buf);
    CHECK(fabs(atof(buf) - 3.5) < 0.01, "step 4, none: the knob's own (%s)", buf);
    synth_step(&syn, 9, 12, 0); synth_render(&syn, b, 128);
    synth_set(&syn, 9, "cutoff", "6");                   /* the knob turned: its own value now */
    synth_step(&syn, 9, 30, 0); synth_render(&syn, b, 128);
    synth_get(&syn, 9, "cutoff", buf, sizeof buf);
    CHECK(fabs(atof(buf) - 6.0) < 0.01, "a step without one: the knob's new value (%s)", buf);
    synth_step(&syn, 9, 12, 0); synth_render(&syn, b, 128);
    synth_step(&syn, 9, -1, 0); synth_render(&syn, b, 128);   /* Stop */
    synth_get(&syn, 9, "cutoff", buf, sizeof buf);
    CHECK(fabs(atof(buf) - 6.0) < 0.01, "Stop: the knob's own back (%s)", buf);
    synth_step(&syn, 9, 12, 0); synth_render(&syn, b, 128);
    synth_locks(&syn, 9, "all -");                       /* cleared: the knob's own at once */
    synth_get(&syn, 9, "cutoff", buf, sizeof buf);
    CHECK(fabs(atof(buf) - 6.0) < 0.01, "cleared: the knob's own (%s)", buf);
    {   /* recorded points (changing): glided through the knob's smoothing, not landed at once */
        moono_t *mm = moono_host_engine_v(syn.v[synth_voice_of(&syn, 9)].inst);
        synth_set(&syn, 9, "cutoff", "6"); synth_step(&syn, 9, 30, 0); synth_render(&syn, b, 128);
        for (int q = 0; q < 200; q++) synth_render(&syn, b, 128);          /* settled at 0.6 */
        synth_locks(&syn, 9, "0 cutoff 36 0.1 0.15 0.2 0.25 0.3 0.35");
        synth_step(&syn, 9, 36, 0); synth_render(&syn, b, 128);
        CHECK(mm && mm->s_cut > 0.3f, "a recorded move glides (%.3f)", mm ? mm->s_cut : -1.0f);
        CHECK(mm && fabsf(mm->p[MP_CUTOFF] - 0.1f) < 0.001f, "to its value (%.3f)", mm ? mm->p[MP_CUTOFF] : -1.0f);
        synth_locks(&syn, 9, "all -");
    }
    {   /* macros: a step's value sits under a delta macro (BRIT +5: +3 on the cutoff); a macro knob
         * can be sequenced too; the saved sound never holds a step's value */
        moono_t *mm = moono_host_engine_v(syn.v[synth_voice_of(&syn, 9)].inst);
        synth_set(&syn, 9, "preset", "0");
        synth_set(&syn, 9, "cutoff", "5");
        synth_set(&syn, 9, "macro1_v", "5");
        CHECK(mm && fabsf(mm->p[MP_CUTOFF] - 0.8f) < 0.001f, "BRIT +5 over the knob (%.3f)", mm ? mm->p[MP_CUTOFF] : -1.0f);
        synth_locks(&syn, 9, "0 cutoff 12 0.1 0.1 0.1 0.1 0.1 0.1");
        synth_step(&syn, 9, 12, 0); synth_render(&syn, b, 128);
        CHECK(mm && fabsf(mm->p[MP_CUTOFF] - 0.4f) < 0.001f, "step 3's cutoff, BRIT on it (%.3f)", mm ? mm->p[MP_CUTOFF] : -1.0f);
        synth_get(&syn, 9, "state", st, sizeof st);
        CHECK(strstr(st, ";cutoff=0.5;") != NULL, "the state keeps the knob's cutoff, not the step's");
        synth_locks(&syn, 9, "1 macro1_v 18 -5 -5 -5 -5 -5 -5");   /* step 4: BRIT full left */
        synth_step(&syn, 9, 18, 0); synth_render(&syn, b, 128);
        CHECK(mm && fabsf(mm->p[MP_CUTOFF] - 0.2f) < 0.001f, "step 4: BRIT -5 from the step (%.3f)", mm ? mm->p[MP_CUTOFF] : -1.0f);
        synth_get(&syn, 9, "macro1_v", buf, sizeof buf);
        CHECK(fabs(atof(buf) + 5.0) < 0.01, "the macro knob shows the step's (%s)", buf);
        synth_get(&syn, 9, "state", st, sizeof st);
        CHECK(strstr(st, ";macro1_v=5;") != NULL, "the state keeps the knob's BRIT");
        synth_step(&syn, 9, 30, 0); synth_render(&syn, b, 128);
        CHECK(mm && fabsf(mm->p[MP_CUTOFF] - 0.8f) < 0.001f, "no step values: the knob's own (%.3f)", mm ? mm->p[MP_CUTOFF] : -1.0f);
        synth_locks(&syn, 9, "all -");
        synth_set(&syn, 9, "macro1_v", "0");
    }
    synth_locks(&syn, 9, "3 quality 0 1");               /* Quality is not per step */
    CHECK(syn.v[synth_voice_of(&syn, 9)].lock[3].param < 0, "no per-step Quality");
    CHECK(synth_get(&syn, 9, "cc:14:127", buf, sizeof buf) > 0 && !strcmp(buf, "cutoff 1.00000"), "CC 14 = cutoff (%s)", buf);
    CHECK(synth_get(&syn, 9, "cc:2:10", buf, sizeof buf) < 0, "CC 2 (not in the map): nothing");   /* (3 is the delay's Mix mode) */
    synth_free(&syn);

    if (fails) { printf("%d FAILED\n", fails); return 1; }
    printf("synth tests: all passed\n");
    return 0;
}
