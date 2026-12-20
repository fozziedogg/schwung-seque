/* Drive the plugin the way Schwung does and check it. Built two ways:
 *   - on the Mac, linked with src/plugin.c (scripts/test.sh);
 *   - in the arm64 Linux container, loading build/moono/dsp.so with dlopen (-DUSE_DLOPEN).
 * Writes the contract to build/contract.json for the param-pages validator. Exit 0 when all pass. */
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#ifdef USE_DLOPEN
#include <dlfcn.h>
#endif
#include "../src/plugin_api_v1.h"
#ifndef USE_DLOPEN
#include "../dsp/moono_dsp.h"
#include "../dsp/moono_delay.h"
#endif

#ifndef USE_DLOPEN
plugin_api_v2_t *move_plugin_init_v2(const host_api_v1_t *host);
#endif

static int fails = 0;
#define CHECK(cond, ...) do { if (!(cond)) { fails++; printf("FAIL: " __VA_ARGS__); printf("\n"); } } while (0)

static plugin_api_v2_t *api;

static const char *get(void *in, const char *key) {
    static char buf[65536];
    int r = api->get_param(in, key, buf, sizeof buf);
    return r < 0 ? NULL : buf;
}

static const char *get_copy(void *in, const char *key) {   /* (a second buffer, to compare two reads) */
    static char buf2[4096];
    int r = api->get_param(in, key, buf2, sizeof buf2);
    return r < 0 ? "" : buf2;
}

static void note(void *in, int n, int v) { uint8_t m[3] = { (uint8_t)(v ? 0x90 : 0x80), (uint8_t)n, (uint8_t)v }; api->on_midi(in, m, 3, 0); }

/* render `blocks` blocks; returns peak, counts samples at full scale */
static int render(void *in, int blocks, int *clipped) {
    int16_t out[256];
    int peak = 0;
    for (int b = 0; b < blocks; b++) {
        api->render_block(in, out, 128);
        for (int i = 0; i < 256; i++) {
            int a = abs(out[i]);
            if (a > peak) peak = a;
            if (clipped && a >= 32767) (*clipped)++;
        }
    }
    return peak;
}

static const char *KEYS[] = { "cutoff", "emphasis", "contour", "drive", "glide", "osc2_tune", "osc1_wave", "osc2_wave",
    "pw", "pw2", "osc1_lvl", "osc2_lvl", "sub_lvl", "noise_lvl", "bass_comp", "level", "f_attack", "f_decay",
    "f_sustain", "f_release", "a_attack", "a_decay", "a_sustain", "a_release", "keytrack", "vel_filt", "vel_amp",
    "legato", "env_reset", "f_reset", "age", "quality", "filter", "lfo_rate", "lfo_wave", "lfo_pitch", "lfo_filt", "lfo_fade",
    "lfo_sync", "lfo_trig", "lfo_amt", "lfo_dest", "mod_amt", "mod_dest", "mod_src", "press_filt", "a_dshape", "f_dshape", "sub_wave", "noise_pink", "osc_sync", "osc2_lo", "lfo_pol", "f_invert", "pitch",
    "dly_time", "dly_sync", "dly_fdbk", "dly_tone", "dly_space", "dly_ping", "dly_mix", "dly_mode", "dly_type", "osc_reset", "voice", "osc2_ffm", "ffm_src", "ffm_ncol", "comp", "prio", "a_loop", "f_loop", "comp_rel", "spr_mix", "spr_type" };
#define NKEYS ((int)(sizeof KEYS / sizeof KEYS[0]))


/* render n blocks of the left channel into x */
static void grab(void *in, int blocks, float *x) {
    int16_t out[256];
    for (int b = 0; b < blocks; b++) { api->render_block(in, out, 128); for (int i = 0; i < 128; i++) x[b * 128 + i] = out[i * 2] / 32768.0f; }
}
/* brightness: mean |slope| over mean |level| */
static double bright(const float *x, int n) {
    double d = 0, a = 0;
    for (int i = 1; i < n; i++) { d += fabs(x[i] - x[i - 1]); a += fabs(x[i]); }
    return d / (a + 1e-12);
}
/* a frequency's level in x (Goertzel; a sine of amplitude A reads A) */
static double tone_at(const float *x, int n, double hz) {
    double w = 2 * M_PI * hz / 44100.0, c = 2 * cos(w), s1 = 0, s2 = 0;
    for (int i = 0; i < n; i++) { double s0 = x[i] + c * s1 - s2; s2 = s1; s1 = s0; }
    return 2 * sqrt(fmax(0, s1 * s1 + s2 * s2 - c * s1 * s2)) / n;
}
static void midi3(void *in, int st, int d1, int d2) { uint8_t m[3] = { (uint8_t)st, (uint8_t)d1, (uint8_t)d2 }; api->on_midi(in, m, 3, 0); }

/* the host's tempo and transport, as Schwung's host_api gives them */
static float fake_bpm = 120.0f;
static double fake_beat = -1.0;
static float host_bpm(void) { return fake_bpm; }
static double host_beat(void) { return fake_beat; }
static host_api_v1_t fake_host;

static float lfo_now(void *in) { return (float)atof(get(in, "lfo_value")); }

/* the sound these tests were written for: the defaults before Init was retuned (2026-12-12), so
 * a test of one thing isn't moved by Init's own sound (panel units) */
static void classic(void *in) {
    static const char *kv[][2] = { { "cutoff", "5.5" }, { "emphasis", "2" }, { "contour", "4" }, { "drive", "2.5" },
        { "osc2_lvl", "6" }, { "sub_wave", "0" }, { "a_release", "0.88" }, { "age", "4" }, { "lfo_rate", "7" },
        { "lfo_sync", "0" }, { "press_filt", "4" }, { "dly_time", "5.55" }, { "dly_sync", "0" } };
    for (size_t i = 0; i < sizeof kv / sizeof kv[0]; i++) api->set_param(in, kv[i][0], kv[i][1]);
}

int main(int argc, char **argv) {
    fake_host.get_bpm = host_bpm;
    fake_host.get_beat_position = host_beat;
#ifdef USE_DLOPEN
    const char *so = argc > 1 ? argv[1] : "build/moono/dsp.so";
    void *h = dlopen(so, RTLD_NOW | RTLD_LOCAL);
    if (!h) { printf("FAIL: dlopen %s: %s\n", so, dlerror()); return 1; }
    move_plugin_init_v2_fn init = (move_plugin_init_v2_fn)dlsym(h, MOVE_PLUGIN_INIT_V2_SYMBOL);
    if (!init) { printf("FAIL: no %s exported\n", MOVE_PLUGIN_INIT_V2_SYMBOL); return 1; }
    api = init(&fake_host);
#else
    (void)argc; (void)argv;
    api = move_plugin_init_v2(&fake_host);
#endif
    CHECK(api && api->api_version == 2, "api version");
    void *in = api->create_instance("/tmp", NULL);
    CHECK(in != NULL, "create_instance");

    /* Moono draws its own screen: no ui_hierarchy (that is what makes Schwung load ui_chain.js),
     * the same pages as ui_pages for control surfaces */
    CHECK(get(in, "ui_hierarchy") == NULL, "ui_hierarchy must be refused");
    { const char *pg = get(in, "ui_pages"); CHECK(pg && pg[0] == '{', "ui_pages"); }

    /* contract */
    const char *cp = get(in, "chain_params");
    CHECK(cp && cp[0] == '[', "chain_params");
    FILE *f = fopen("build/contract.json", "w");
    if (f) {
        fprintf(f, "{\"chain_params\":%s,", cp);
        const char *pg = get(in, "ui_pages");
        fprintf(f, "\"ui_pages\":%s}\n", pg ? pg : "null");
        fclose(f);
    }

    /* every key reads back what was written (in panel units) */
    for (int i = 0; i < NKEYS; i++) {
        const char *k = KEYS[i];
        const char *before = get(in, k);
        CHECK(before != NULL, "get %s", k);
        const char *v = strstr(k, "wave") ? "2" : !strcmp(k, "legato") || !strcmp(k, "env_reset") || !strcmp(k, "f_reset") || !strcmp(k, "quality") || !strcmp(k, "filter") || !strcmp(k, "mod_ctrl") || !strcmp(k, "lfo_sync") || !strcmp(k, "lfo_trig") || !strcmp(k, "noise_pink") || !strcmp(k, "osc_sync") || !strcmp(k, "osc2_lo") || !strcmp(k, "lfo_pol") || !strcmp(k, "f_invert") || !strcmp(k, "dly_sync") || !strcmp(k, "dly_ping") || !strcmp(k, "dly_mode") || !strcmp(k, "dly_type") || !strcmp(k, "spr_type") || !strcmp(k, "osc_reset") || !strcmp(k, "voice") || !strcmp(k, "lfo_dest") || !strcmp(k, "mod_dest") || !strcmp(k, "mod_src") || !strcmp(k, "ffm_src") || !strcmp(k, "prio") || !strcmp(k, "a_loop") || !strcmp(k, "f_loop") ? "1"
                      : !strcmp(k, "lfo_fade") ? "-2.500" : !strcmp(k, "osc2_tune") ? "-7.030" : "3.700";
        api->set_param(in, k, v);
        const char *after = get(in, k);
        CHECK(after && fabs(atof(after) - atof(v)) < 0.002, "%s: wrote %s, read %s", k, v, after ? after : "(null)");
    }
    api->set_param(in, "osc1_wave", "Square");
    CHECK(!strcmp(get(in, "osc1_wave"), "1"), "enum by name (the knob's order: Saw Square Pulse Tri Shark)");
    /* the waves: the knob steps Saw Square Pulse (Narrow) Tri Shark, the sound keeps the engine's index */
    api->set_param(in, "osc1_wave", "3");
    CHECK(strstr(get(in, "state"), ";osc1_wave=0;") != NULL, "osc 1 knob 3 = Tri, stored as 0");
    api->set_param(in, "osc2_wave", "3");
    CHECK(strstr(get(in, "state"), ";osc2_wave=5;") != NULL, "osc 2 knob 3 = Narrow, stored as 5");
    api->set_param(in, "osc2_wave", "Shark");
    CHECK(!strcmp(get(in, "osc2_wave"), "5"), "Shark: osc 2's last");
    api->set_param(in, "osc1_wave", "Narrow");
    CHECK(!strcmp(get(in, "osc1_wave"), "2"), "osc 1 has no Narrow: it reads as Pulse");
    {
        const char *cp = get(in, "chain_params"); int k = cp ? 1 : 0;
        CHECK(k > 0 && strstr(cp, "[\"Saw\",\"Square\",\"Pulse\",\"Tri\",\"Shark\"]") != NULL, "osc 1's options in the knob's order");
        CHECK(k > 0 && strstr(cp, "[\"Saw\",\"Square\",\"Pulse\",\"Narrow\",\"Tri\",\"Shark\"]") != NULL, "osc 2's options in the knob's order");
    }
    api->set_param(in, "osc1_wave", "Square");
    api->set_param(in, "quality", "Normal");
    CHECK(!strcmp(get(in, "quality"), "0"), "quality by name");
    /* Filter: Clean (Pair) / Grit (Stages), a sound's: by name, in the state, Clean for a new sound */
    api->set_param(in, "filter", "Grit");
    CHECK(!strcmp(get(in, "filter"), "1"), "filter by name");
    CHECK(strstr(get(in, "state"), ";filter=2"), "filter in the state");
    api->set_param(in, "filter", "Clean");
    CHECK(strstr(get(in, "state"), ";filter=1"), "Clean in the state");
    api->set_param(in, "filter", "default");
    CHECK(!strcmp(get(in, "filter"), "1"), "filter default: Grit");
    {
        void *f2 = api->create_instance(".", NULL);
        api->set_param(f2, "state", "moono=5;filter=2");
        CHECK(!strcmp(get(f2, "filter"), "1"), "a state's Grit restores");
        api->set_param(f2, "state", "moono=5;cutoff=.5");
        CHECK(!strcmp(get(f2, "filter"), "0"), "a sound from before version 6: Clean, as it was made");
        api->set_param(f2, "state", "cutoff=.5");
        CHECK(!strcmp(get(f2, "filter"), "0"), "a sound with no version: Clean");
        api->set_param(f2, "state", "moono=6;cutoff=.5");
        CHECK(!strcmp(get(f2, "filter"), "1"), "a version 6 sound without it: Grit");
        api->set_param(f2, "state", "moono=6;filter=0");
        CHECK(!strcmp(get(f2, "filter"), "0"), "Linear in a state: Clean");
        api->set_param(f2, "preset", "0");
        CHECK(!strcmp(get(f2, "filter"), "1"), "Init: Grit");
        api->set_param(f2, "preset", "2");
        CHECK(!strcmp(get(f2, "filter"), "1"), "Round Bass: Grit");
        api->set_param(f2, "preset", "3");
        CHECK(!strcmp(get(f2, "filter"), "1"), "Glide Lead: Grit");
        api->set_param(f2, "preset", "1");
        CHECK(!strcmp(get(f2, "filter"), "0"), "Long Pluck: Clean");
        api->set_param(f2, "preset", "4");
        CHECK(!strcmp(get(f2, "filter"), "0"), "Slow Pad: Clean");
        api->destroy_instance(f2);
    }
    api->set_param(in, "filter", "Grit");

    /* state round trip: a new instance restored from the state is the same sound */
    const char *st = get(in, "state");
    CHECK(st && strstr(st, "moono=9"), "state");
    char saved[4096];
    snprintf(saved, sizeof saved, "%s", st);
    void *in2 = api->create_instance("/tmp", NULL);
    api->set_param(in2, "state", saved);
    for (int i = 0; i < NKEYS; i++) {
        char a[64];
        snprintf(a, sizeof a, "%.63s", get(in, KEYS[i]));
        const char *b = get(in2, KEYS[i]);
        CHECK(fabs(atof(a) - atof(b)) < 0.002, "state round trip %s: %s vs %s", KEYS[i], a, b);
    }
    api->destroy_instance(in2);

    /* presets: each makes sound, none clips, the name follows */
    int np = atoi(get(in, "preset_count"));
    CHECK(np >= 5, "preset_count %d", np);
    printf("presets:\n");
    for (int p = 0; p < np; p++) {
        char v[16]; snprintf(v, sizeof v, "%d", p);
        api->set_param(in, "preset", v);
        int clipped = 0, peak = 0;
        static const int line[] = { 36, 43, 48, 36, 39, 46 };
        for (int k = 0; k < 6; k++) {
            note(in, line[k], 64 + 10 * k);
            int on = render(in, 60, &clipped);
            note(in, line[k], 0);
            int off = render(in, 20, &clipped);
            if (on > peak) peak = on;
            if (off > peak) peak = off;
        }
        render(in, 200, NULL);
        printf("  %-11s peak %5.1f dBFS%s\n", get(in, "preset_name"), 20 * log10(peak / 32768.0 + 1e-9), clipped ? "  CLIPPED" : "");
        CHECK(peak > 300, "preset %d is silent", p);
        CHECK(clipped == 0, "preset %d clips (%d samples)", p, clipped);
    }

    /* pitch bend and all-notes-off don't break anything; silence after release */
    api->set_param(in, "preset", "0"); classic(in);
    uint8_t bend[3] = { 0xE0, 0, 0x60 };
    note(in, 48, 100); api->on_midi(in, bend, 3, 0); render(in, 50, NULL);
    uint8_t ano[3] = { 0xB0, 123, 0 };
    api->on_midi(in, ano, 3, 0);
    render(in, 2000, NULL);
    int tail = render(in, 10, NULL);
    CHECK(tail < 3, "not silent after all-notes-off: %d", tail);

    /* pressure opens the filter; pressure on another pad does not */
    {
        static float a[128 * 100], b[128 * 100], c[128 * 100];
        api->set_param(in, "preset", "2");                       /* Round Bass: it sustains */
        api->set_param(in, "cutoff", "3");
        api->set_param(in, "press_filt", "6"); api->set_param(in, "age", "0");   /* (no drift between the readings) */
        note(in, 40, 100); render(in, 700, NULL);                /* (its envelopes settled) */
        grab(in, 100, a);
        midi3(in, 0xA0, 52, 127); render(in, 40, NULL); grab(in, 100, b);    /* another pad */
        midi3(in, 0xA0, 40, 127); render(in, 40, NULL); grab(in, 100, c);    /* the sounding pad */
        note(in, 40, 0); render(in, 400, NULL);
        double ba = bright(a, 12800), bb = bright(b, 12800), bc = bright(c, 12800);
        printf("pressure: brightness %.3f, other pad %.3f, pressed %.3f\n", ba, bb, bc);
        CHECK(fabs(bb / ba - 1) < 0.05, "pressure on another pad changed the sound (%.3f -> %.3f)", ba, bb);
        CHECK(bc > ba * 1.3, "pressure did not open the filter (%.3f -> %.3f)", ba, bc);
        midi3(in, 0xD0, 0, 0); render(in, 40, NULL);
    }
    /* vibrato by the wheel (MOD> on LFO Amt, all the way: Mod Ctrl's old Wheel): none at wheel 0, plenty at 127 */
    {
        static float off[128 * 120], w0[128 * 120], w1[128 * 120];
        const char *setup[][2] = { { "preset", "0" }, { "age", "0" }, { "lfo_wave", "0" }, { "lfo_rate", "7" } };
        for (int pass = 0; pass < 3; pass++) {
            for (size_t k = 0; k < 4; k++) api->set_param(in, setup[k][0], setup[k][1]);
            api->set_param(in, "lfo_pitch", pass ? "8" : "0");
            api->set_param(in, "mod_dest", "0"); api->set_param(in, "mod_amt", "5"); api->set_param(in, "mod_src", "0");
            midi3(in, 0xB0, 1, pass == 2 ? 127 : 0);
            note(in, 48, 100); render(in, 60, NULL);
            grab(in, 120, pass == 0 ? off : pass == 1 ? w0 : w1);
            note(in, 48, 0); render(in, 400, NULL);
        }
        /* pitch spread: zero-crossing intervals */
        double sp[3];
        float *xs[3] = { off, w0, w1 };
        for (int k = 0; k < 3; k++) {
            double mn = 1e9, mx = 0; int last = -1;
            for (int i = 1; i < 128 * 120; i++) if (xs[k][i - 1] < 0 && xs[k][i] >= 0) {
                if (last >= 0) { double d = i - last; if (d > 20) { if (d < mn) mn = d; if (d > mx) mx = d; } }
                last = i;
            }
            sp[k] = mx / mn;
        }
        printf("vibrato by wheel: period spread %.3f off, %.3f wheel 0, %.3f wheel full\n", sp[0], sp[1], sp[2]);
        CHECK(sp[1] < sp[0] + 0.02, "vibrato at mod wheel 0 (spread %.3f)", sp[1]);
        CHECK(sp[2] > sp[0] + 0.05, "no vibrato at full mod wheel (spread %.3f)", sp[2]);
        midi3(in, 0xB0, 1, 0);
        api->set_param(in, "mod_amt", "0");
        api->set_param(in, "lfo_pitch", "0");
    }

    /* LFO> (an LFO on a control of your choice) and MOD> (the wheel, likewise) */
    {
        static float x[128 * 200];
        /* MOD> on Cutoff: the wheel opens the filter */
        double br[2];
        for (int w = 0; w < 2; w++) {
            api->set_param(in, "preset", "0"); classic(in); api->set_param(in, "age", "0");
            api->set_param(in, "cutoff", "3"); api->set_param(in, "contour", "0"); api->set_param(in, "a_sustain", "10");
            api->set_param(in, "mod_dest", "1"); api->set_param(in, "mod_amt", "4");
            midi3(in, 0xB0, 1, w ? 127 : 0);
            note(in, 45, 100); render(in, 40, NULL); grab(in, 100, x);
            br[w] = bright(x, 128 * 100);
            note(in, 45, 0); render(in, 1000, NULL);
        }
        midi3(in, 0xB0, 1, 0); api->set_param(in, "mod_amt", "0");
        CHECK(br[1] > br[0] * 1.5, "MOD> on Cutoff: the wheel opens the filter (brightness %.3f -> %.3f)", br[0], br[1]);
        /* MOD> from Pressure instead: the wheel does nothing */
        api->set_param(in, "mod_dest", "1"); api->set_param(in, "mod_amt", "4"); api->set_param(in, "mod_src", "1");
        api->set_param(in, "cutoff", "3"); api->set_param(in, "contour", "0");
        midi3(in, 0xB0, 1, 127);
        note(in, 45, 100); render(in, 40, NULL); grab(in, 100, x);
        double bp = bright(x, 128 * 100);
        note(in, 45, 0); render(in, 1000, NULL);
        midi3(in, 0xB0, 1, 0); api->set_param(in, "mod_amt", "0"); api->set_param(in, "mod_src", "0");
        CHECK(bp < br[1] * 0.8, "MOD> source Pressure: the wheel leaves it (%.3f, wheel-driven %.3f)", bp, br[1]);
        /* LFO> on Level at audio rate: amplitude modulation, sidebands at the note +- the LFO */
        double side[2], f0 = 0;
        for (int on = 0; on < 2; on++) {
            api->set_param(in, "preset", "0"); classic(in); api->set_param(in, "age", "0");
            api->set_param(in, "osc1_wave", "Tri"); api->set_param(in, "osc2_lvl", "0"); api->set_param(in, "sub_lvl", "0");
            api->set_param(in, "cutoff", "10"); api->set_param(in, "a_sustain", "10"); api->set_param(in, "lfo_trig", "Free");
            api->set_param(in, "lfo_sync", "Time"); api->set_param(in, "lfo_rate", "10");          /* 1 kHz */
            api->set_param(in, "lfo_dest", "1"); api->set_param(in, "lfo_amt", on ? "3" : "0");     /* Level */
            note(in, 57, 100); render(in, 50, NULL); grab(in, 200, x);
            if (!on) { double best = 0; for (double f = 20; f < 3000; f += 1) { double v = tone_at(x, 128 * 200, f); if (v > best) { best = v; f0 = f; } } }
            side[on] = tone_at(x, 128 * 200, f0 + 1000.0);
            note(in, 57, 0); render(in, 1000, NULL);
        }
        CHECK(side[1] > side[0] * 4.0, "LFO> on Level at audio rate: AM sideband at %.0f Hz (%.4f with, %.4f without)", f0 + 1000, side[1], side[0]);
        printf("LFO>/MOD>: wheel on cutoff %.3f -> %.3f; AM sideband %.4f vs %.4f\n", br[0], br[1], side[1], side[0]);
        /* a sound saved with Mod Ctrl Wheel comes back as MOD> on LFO Amt, all the way */
        api->set_param(in, "state", "moono=5;mod_ctrl=1;lfo_pitch=0.5");
        CHECK(atof(get(in, "mod_amt")) > 4.9 && atoi(get(in, "mod_dest")) == 0 && atoi(get(in, "mod_src")) == 0,
              "old Mod Ctrl Wheel: MOD> LFO Amt +5 from the wheel (%s, %s, %s)", get(in, "mod_amt"), get(in, "mod_dest"), get(in, "mod_src"));
        api->set_param(in, "state", "moono=5;mod_ctrl=3;lfo_pitch=0.5;lfo_filt=0.4");
        CHECK(atof(get(in, "lfo_pitch")) < 0.01 && atof(get(in, "lfo_filt")) < 0.01, "old Mod Ctrl Off: no LFO (%s, %s)", get(in, "lfo_pitch"), get(in, "lfo_filt"));
        api->set_param(in, "preset", "0"); classic(in);
    }

    /* sounds saved before 0.4: Osc 2 octave + detune fold into Osc 2 Tune, LFO Delay into Fade */
    {
        api->set_param(in, "state", "moono=1;osc2_oct=1;detune=1;lfo_delay=0.5");
        CHECK(fabs(atof(get(in, "osc2_tune")) - (-12.0 + 0.5)) < 0.01, "old oct+detune -> tune %s", get(in, "osc2_tune"));
        CHECK(fabs(atof(get(in, "lfo_fade")) - (-2.5)) < 0.01, "old delay -> fade %s", get(in, "lfo_fade"));
        api->set_param(in, "state", "moono=1;osc2_oct=4");
        CHECK(fabs(atof(get(in, "osc2_tune")) - 24.0) < 0.01, "old +2 oct -> tune %s", get(in, "osc2_tune"));
        api->set_param(in, "osc2_tune", "7.03");                 /* 7 semitones 3 cents survives a state */
        static char st2[8192];
        snprintf(st2, sizeof st2, "%s", get(in, "state"));
        api->set_param(in, "state", st2);
        CHECK(fabs(atof(get(in, "osc2_tune")) - 7.03) < 0.002, "tune through state %s", get(in, "osc2_tune"));
        api->set_param(in, "preset", "2");                       /* Round Bass: Osc 2 an octave down */
        CHECK(fabs(atof(get(in, "osc2_tune")) + 12.0) < 0.01, "Round Bass tune %s", get(in, "osc2_tune"));
        api->set_param(in, "preset", "0"); classic(in);
    }

    /* decay and release, 5 ms .. 10 s since state version 2: an older state keeps its times */
    {
        api->set_param(in, "state", "moono=1;a_decay=0.5;f_release=0.1");
        CHECK(fabs(atof(get(in, "a_decay")) - 3.485) < 0.01, "old a_decay 0.5 (70 ms) -> %s", get(in, "a_decay"));
        CHECK(fabs(atof(get(in, "f_release"))) < 0.001, "old f_release 0.1 (1.3 ms) -> the 5 ms floor, %s", get(in, "f_release"));
        api->set_param(in, "state", "moono=2;a_decay=0.5");
        CHECK(fabs(atof(get(in, "a_decay")) - 5.0) < 0.01, "a version 2 state is taken as is: %s", get(in, "a_decay"));
        CHECK(strstr(get(in, "state"), "moono=9;") != NULL, "states are written as version 9");
        /* 7: keytracking from C1: an older sound's cutoff comes down by 2 x keytrack's reach octaves
         * (0..1 = 10 octaves), so it plays the same; a version 7 sound is taken as is */
        api->set_param(in, "state", "moono=6;cutoff=0.5;keytrack=0.5");
        CHECK(fabs(atof(get(in, "cutoff")) - 10.0 * (0.5 - 0.2 * 0.625)) < 0.01, "v6 cutoff lowered for C1 keytracking: %s", get(in, "cutoff"));
        api->set_param(in, "state", "moono=7;cutoff=0.5;keytrack=0.5");
        CHECK(fabs(atof(get(in, "cutoff")) - 5.0) < 0.01, "v7 cutoff as saved: %s", get(in, "cutoff"));
        /* 8: Resonance's top spread out: an older sound keeps its loop gain (4.6 x the knob), so the knob
         * moves past 8; below 8 nothing moves; a version 8 sound is taken as is */
        {
            const float old[5] = { 0.5f, 0.8f, 0.85f, 0.9f, 1.0f }, want[5] = { 5.0f, 8.0f, 9.078f, 9.617f, 10.0f };
            for (int i = 0; i < 5; i++) {
                char st[64]; snprintf(st, sizeof st, "moono=7;emphasis=%g", old[i]);
                api->set_param(in, "state", st);
                CHECK(fabs(atof(get(in, "emphasis")) - want[i]) < 0.01, "v7 emphasis %g -> %s (want %.3f)", old[i], get(in, "emphasis"), want[i]);
            }
            api->set_param(in, "state", "moono=8;emphasis=0.9");
            CHECK(fabs(atof(get(in, "emphasis")) - 9.0) < 0.01, "v8 emphasis as saved: %s", get(in, "emphasis"));
        }
        api->set_param(in, "state", "moono=2;a_dshape=0.25");   /* an older state's shape: turned the other way */
        CHECK(fabs(atof(get(in, "a_dshape")) - 7.5) < 0.01, "old a_dshape 0.25 -> %s", get(in, "a_dshape"));
        api->set_param(in, "state", "moono=2;a_decay=0.5");
        CHECK(fabs(atof(get(in, "a_dshape")) - 10.0) < 0.01, "an old state without one: natural (%s)", get(in, "a_dshape"));
        api->set_param(in, "state", "moono=2;env_reset=1");   /* Env Reset reset both contours */
        CHECK(atof(get(in, "env_reset")) == 1 && atof(get(in, "f_reset")) == 1, "old env_reset 1: both (%s %s)", get(in, "env_reset"), get(in, "f_reset"));
        api->set_param(in, "state", "moono=3;env_reset=1");
        CHECK(atof(get(in, "f_reset")) == 0, "a version 3 state: Amp Reset only");
        api->set_param(in, "preset", "0"); classic(in);
    }

    /* Shift + aDEC: a percussive decay falls faster from the peak and keeps its tail */
    {
        int early[2], late[2];
        for (int sh = 0; sh < 2; sh++) {
            api->set_param(in, "preset", "0"); classic(in);
            api->set_param(in, "a_sustain", "0"); api->set_param(in, "a_decay", "5"); api->set_param(in, "a_release", "5");
            api->set_param(in, "a_dshape", sh ? "0" : "10");   /* down: percussive */
            note(in, 45, 127); render(in, 30, NULL);              /* 80 ms in */
            early[sh] = render(in, 8, NULL);
            render(in, 60, NULL);                                 /* ~0.26 s in */
            late[sh] = render(in, 8, NULL);
            note(in, 45, 0); render(in, 2000, NULL);
        }
        CHECK(early[1] < early[0] * 0.6, "percussive drops faster at first (%d vs %d)", early[1], early[0]);
        CHECK(late[1] > 0 && late[1] > late[0] * 0.15, "and still has a tail (%d vs %d)", late[1], late[0]);
        api->set_param(in, "preset", "0"); classic(in);
    }

    /* Bass Comp: starts at 10, the bass staying as RES rises; a saved sound keeps its own, one without it 3 */
    {
        char v[32]; int pk[2];
        api->set_param(in, "preset", "0"); api->get_param(in, "bass_comp", v, sizeof v);
        CHECK(atof(v) == 10.0, "a new sound's Bass Comp: %s", v);
        for (int r = 0; r < 2; r++) {
            api->set_param(in, "preset", "0"); classic(in); api->set_param(in, "bass_comp", "default");
            api->set_param(in, "osc2_lvl", "0"); api->set_param(in, "sub_lvl", "0"); api->set_param(in, "noise_lvl", "0");   /* (one oscillator: two beat) */
            api->set_param(in, "cutoff", "6"); api->set_param(in, "contour", "0"); api->set_param(in, "a_sustain", "10"); api->set_param(in, "emphasis", r ? "4.35" : "0");
            note(in, 33, 100); render(in, 100, NULL);
            static float x[128 * 200]; grab(in, 200, x);
            double lp = 0, lp2 = 0, e = 0; for (int i = 0; i < 128 * 200; i++) { lp += (x[i] - lp) * 0.0212; lp2 += (lp - lp2) * 0.0212; e += lp2 * lp2; }
            pk[r] = (int)(2000.0 * log10(e + 1e-12));      /* under 150 Hz, 1/100 dB */
            note(in, 33, 0); render(in, 1000, NULL);
        }
        printf("bass at mid RES: %.1f dB\n", (pk[1] - pk[0]) / 100.0);
        CHECK(pk[1] - pk[0] > -450, "the bass at mid RES: %.1f dB", (pk[1] - pk[0]) / 100.0);
        api->set_param(in, "state", "moono=9;bass_comp=.4"); api->get_param(in, "bass_comp", v, sizeof v); CHECK(atof(v) == 4.0, "a saved Bass Comp: %s", v);
        api->set_param(in, "state", "moono=9;cutoff=.5"); api->get_param(in, "bass_comp", v, sizeof v); CHECK(atof(v) == 3.0, "a sound without Bass Comp: %s", v);
        api->set_param(in, "preset", "0");
    }

    /* Shift + SUB: Sine and Tri are far rounder than the square, about as loud */
    {
        static float x[6][128 * 200];
        double br[6], rms[6];
        for (int w = 0; w < 6; w++) {
            api->set_param(in, "preset", "0"); classic(in);
            api->set_param(in, "osc1_lvl", "0"); api->set_param(in, "osc2_lvl", "0"); api->set_param(in, "noise_lvl", "0");
            api->set_param(in, "sub_lvl", "8"); api->set_param(in, "cutoff", "10"); api->set_param(in, "a_sustain", "10");
            { char b[4]; snprintf(b, sizeof b, "%d", w); api->set_param(in, "sub_wave", b); }
            note(in, 45, 100); render(in, 100, NULL);
            grab(in, 200, x[w]);
            {   /* the share of its energy above ~1 kHz (a one-pole high-pass) */
                double lp = 0, hi = 0, all = 0, c = 1.0 - exp(-2.0 * M_PI * 1000.0 / 44100.0);
                for (int i = 0; i < 128 * 200; i++) { lp += (x[w][i] - lp) * c; double h = x[w][i] - lp; hi += h * h; all += (double)x[w][i] * x[w][i]; }
                br[w] = hi / (all + 1e-12); rms[w] = sqrt(all / (128 * 200));
            }
            note(in, 45, 0); render(in, 1000, NULL);
        }
        CHECK(br[1] < br[0] * 0.2 && br[2] < br[0] * 0.5, "sub: sine and tri rounder than square (%.3f %.3f %.3f)", br[0], br[1], br[2]);
        /* (by RMS: the triangle's rounded corners lower its peaks, not its loudness) */
        CHECK(rms[1] > rms[0] * 0.65 && rms[2] > rms[0] * 0.65, "sub: sine and tri not much quieter (rms %.3f %.3f %.3f)", rms[0], rms[1], rms[2]);
        printf("sub, rms: square %.3f, sine %.3f, tri %.3f\n", rms[0], rms[1], rms[2]);
        CHECK(br[4] < br[3] * 0.2 && br[5] < br[3] * 0.5, "sub -2: sine and tri rounder than square (%.3f %.3f %.3f)", br[3], br[4], br[5]);
        {   /* -2 is an octave below -1: half the zero crossings */
            int z1 = 0, z2 = 0;
            for (int i = 1; i < 128 * 200; i++) { z1 += (x[1][i - 1] < 0) != (x[1][i] < 0); z2 += (x[4][i - 1] < 0) != (x[4][i] < 0); }
            CHECK(abs(z1 - 2 * z2) <= 2, "sub -2 is an octave below -1 (%d, %d crossings)", z1, z2);
        }
        printf("sub wave brightness -1: %.3f %.3f %.3f  -2: %.3f %.3f %.3f\n", br[0], br[1], br[2], br[3], br[4], br[5]);
        api->set_param(in, "preset", "0"); classic(in);
    }

    /* Shift + 2WAV: Sync. Osc 2 alone, a fifth up: synced, its loudest partial drops to Osc 1's pitch */
    {
        static float x[4096];
        float top[2];
        for (int sy = 0; sy < 2; sy++) {
            api->set_param(in, "preset", "0"); classic(in);
            api->set_param(in, "age", "0"); api->set_param(in, "osc1_lvl", "0"); api->set_param(in, "sub_lvl", "0");
            api->set_param(in, "osc2_lvl", "8"); api->set_param(in, "osc2_wave", "Saw"); api->set_param(in, "osc2_tune", "7");
            api->set_param(in, "cutoff", "10"); api->set_param(in, "a_sustain", "10");
            api->set_param(in, "osc_sync", sy ? "On" : "Off");
            note(in, 57, 100); render(in, 100, NULL);
            grab(in, 32, x);
            double best = 0; top[sy] = 0;
            for (float fq = 100; fq < 1000; fq += 2) {
                double re = 0, im = 0;
                for (int i = 0; i < 4096; i++) { double ph = 2 * M_PI * fq * i / 44100.0; re += x[i] * cos(ph); im += x[i] * sin(ph); }
                if (re * re + im * im > best) { best = re * re + im * im; top[sy] = fq; }
            }
            note(in, 57, 0); render(in, 1000, NULL);
        }
        float r = top[0] / top[1];
        CHECK(r > 1.4f && r < 1.6f, "sync: Osc 2's loudest partial falls a fifth, to Osc 1 (%.0f Hz free, %.0f synced)", top[0], top[1]);
        printf("sync: loudest %.0f Hz free, %.0f Hz synced\n", top[0], top[1]);
    }

    /* Sync band-limited: at C6, Osc 2 square / saw synced and swept, the power off Osc 1's
     * harmonics (aliasing) stays well down (the smoothing was the wrong way round: -14 dB) */
    {
        enum { N = 8192 };
        static float x[N];
        double worst = -999;
        const char *waves[] = { "Saw", "Square", "Pulse" }, *tunes[] = { "0", "3", "7", "12", "19" };
        double f0 = 0;   /* Osc 1's pitch: found from the first run (tune 0: Osc 2 on it, a plain saw) */
        for (int wv = 0; wv < 3; wv++) for (int tn = 0; tn < 5; tn++) {
            api->set_param(in, "preset", "0"); classic(in);
            api->set_param(in, "age", "0"); api->set_param(in, "osc1_lvl", "0"); api->set_param(in, "sub_lvl", "0");
            api->set_param(in, "drive", "0"); api->set_param(in, "emphasis", "0"); api->set_param(in, "contour", "0");
            api->set_param(in, "osc2_lvl", "8"); api->set_param(in, "osc2_wave", waves[wv]); api->set_param(in, "osc2_tune", tunes[tn]);
            api->set_param(in, "cutoff", "10"); api->set_param(in, "a_sustain", "10"); api->set_param(in, "osc_sync", "On");
            note(in, 84, 100); render(in, 60, NULL); grab(in, N / 128, x);
            note(in, 84, 0); render(in, 1000, NULL);
            double tot = 0;
            for (int i = 0; i < N; i++) { x[i] *= 0.5f - 0.5f * cosf(6.2831853f * i / (N - 1)); tot += (double)x[i] * x[i]; }
            tot /= N;
            if (!f0) { double best = 0; for (double f = 800; f < 1400; f += 0.25) { double v = tone_at(x, N, f); if (v > best) { best = v; f0 = f; } } }
            double har = 0;
            for (int k = 1; k * f0 < 20000; k++) { double a = tone_at(x, N, k * f0); har += 0.75 * a * a; }
            double off = 10 * log10(fmax(1e-12, 1.0 - har / tot));
            if (off > worst) worst = off;
        }
        api->set_param(in, "osc_sync", "Off");
        CHECK(worst < -27.0, "Sync at C6: off-harmonic %.1f dB, worst case (as clean as the plain oscillator, -32 here; was -12.5)", worst);
        printf("sync aliasing at C6 (saw / square / pulse, 4 tunings): worst %.1f dB\n", worst);
    }

    /* the mixer: Osc 2 added in unison doubles the level, Drive 0: not squashed by the filter */
    {
        static float x[128 * 64];
        double a[2];
        for (int two = 0; two < 2; two++) {
            api->set_param(in, "preset", "0"); classic(in);
            api->set_param(in, "age", "0"); api->set_param(in, "drive", "0"); api->set_param(in, "emphasis", "0");
            api->set_param(in, "contour", "0"); api->set_param(in, "cutoff", "10"); api->set_param(in, "a_sustain", "10");
            api->set_param(in, "sub_lvl", "0"); api->set_param(in, "osc_reset", "On"); api->set_param(in, "level", "4");
            api->set_param(in, "osc1_lvl", "10"); api->set_param(in, "osc2_tune", "0"); api->set_param(in, "osc2_lvl", two ? "10" : "0");
            note(in, 45, 100); render(in, 60, NULL); grab(in, 64, x);
            a[two] = tone_at(x, 128 * 64, 110.0);
            note(in, 45, 0); render(in, 1000, NULL);
        }
        api->set_param(in, "osc_reset", "Off");
        CHECK(a[1] / a[0] > 1.85, "mixer: Osc 2 added in unison, x%.2f (2 = no squash)", a[1] / a[0]);
        printf("mixer: Osc 2 in unison, level x%.2f\n", a[1] / a[0]);
    }
    /* Shift + NOIS: pink is darker than white, as loud (within 2 dB), at either Quality, and steady
     * (user 2026-12-12: it was 4 dB louder, a quarter of it below 20 Hz, its level wandering 2:1) */
    for (int q = 0; q < 2; q++) {
        static float x[128 * 200];
        double hi[2], lvl[2], wmin = 1e9, wmax = 0;
        for (int pk = 0; pk < 2; pk++) {
            api->set_param(in, "preset", "0"); classic(in);
            api->set_param(in, "quality", q ? "1" : "0");
            api->set_param(in, "osc1_lvl", "0"); api->set_param(in, "osc2_lvl", "0"); api->set_param(in, "sub_lvl", "0");
            api->set_param(in, "noise_lvl", "8"); api->set_param(in, "cutoff", "10"); api->set_param(in, "a_sustain", "10");
            api->set_param(in, "noise_pink", pk ? "Pink" : "White");
            note(in, 57, 100); render(in, 50, NULL);
            grab(in, 200, x);
            double lp = 0, h = 0, all = 0, c = 1.0 - exp(-2.0 * M_PI * 2000.0 / 44100.0);
            for (int i = 0; i < 128 * 200; i++) { lp += (x[i] - lp) * c; h += (x[i] - lp) * (x[i] - lp); all += (double)x[i] * x[i]; }
            hi[pk] = h / (all + 1e-12);
            lvl[pk] = sqrt(all / (128 * 200));
            if (pk) for (int wdw = 0; wdw < 128 * 200 / 2205; wdw++) {   /* 50 ms windows */
                double s2 = 0; for (int i = 0; i < 2205; i++) s2 += (double)x[wdw * 2205 + i] * x[wdw * 2205 + i];
                if (s2 < wmin) wmin = s2;
                if (s2 > wmax) wmax = s2;
            }
            note(in, 57, 0); render(in, 1000, NULL);
        }
        double db = 20 * log10(lvl[1] / lvl[0]), wander = sqrt(wmax / (wmin + 1e-12));
        CHECK(hi[1] < hi[0] * 0.7, "pink noise darker than white (%.3f vs %.3f above 2 kHz)", hi[1], hi[0]);
        CHECK(fabs(db) < 2.0, "quality %d: pink as loud as white (%+.1f dB)", q, db);
        CHECK(wander < 1.6, "quality %d: pink's level steady (50 ms windows within %.2fx)", q, wander);
        printf("noise, quality %d: white %.4f, pink %+.1f dB re white, 50 ms level spread %.2fx\n", q, lvl[0], db, wander);
    }
    api->set_param(in, "quality", "0");
    /* Shift + 2VOL: Osc 2 in Lo leaves the mix and sweeps the filter */
    {
        static float x[128 * 345];
        double spread[2]; int pk[2];
        for (int lo = 0; lo < 2; lo++) {
            api->set_param(in, "preset", "0"); classic(in);
            api->set_param(in, "osc1_lvl", "8"); api->set_param(in, "osc1_wave", "Saw"); api->set_param(in, "sub_lvl", "0");
            api->set_param(in, "osc2_lvl", "10"); api->set_param(in, "osc2_wave", "Square"); api->set_param(in, "osc2_tune", "0");
            api->set_param(in, "cutoff", "5"); api->set_param(in, "contour", "0"); api->set_param(in, "a_sustain", "10");
            api->set_param(in, "osc2_lo", lo ? "On" : "Off");
            note(in, 45, 100); render(in, 100, NULL);
            grab(in, 345, x);                                   /* 1 s: two cycles at 2 Hz */
            double mn = 1e9, mx = 0;
            for (int wdw = 0; wdw < 345 * 128 / 2205; wdw++) {   /* 50 ms windows */
                double s2 = 0; for (int i = 0; i < 2205; i++) s2 += (double)x[wdw * 2205 + i] * x[wdw * 2205 + i];
                if (s2 < mn) mn = s2;
                if (s2 > mx) mx = s2;
            }
            spread[lo] = mx / (mn + 1e-12);
            note(in, 45, 0); render(in, 1000, NULL);
            api->set_param(in, "osc1_lvl", "0");
            note(in, 45, 100); render(in, 100, NULL); pk[lo] = render(in, 100, NULL);
            note(in, 45, 0); render(in, 1000, NULL);
        }
        CHECK(spread[1] > 3 * spread[0], "Lo: the filter swings (window loudness spread %.2f off, %.2f on)", spread[0], spread[1]);
        CHECK(pk[1] < pk[0] / 20, "Lo: Osc 2 leaves the mix (peak %d off, %d on)", pk[0], pk[1]);
        api->set_param(in, "preset", "0"); classic(in);
    }

    /* the DFAM engine (engine=dfam): a key plays it; its sequencer runs on the song's beat; its sound,
     * steps and cables come back with the state; a state without engine= is Moono's */
    {
        void *d = api->create_instance(".", "");
        api->set_param(d, "engine", "dfam");
        CHECK(!strcmp(get(d, "engine"), "dfam"), "engine dfam (%s)", get(d, "engine"));
        note(d, 48, 110);
        CHECK(render(d, 40, NULL) > 1000, "a key plays the DFAM");
        api->set_param(d, "df_p3", "0.6"); api->set_param(d, "df_v2", "0.25"); api->set_param(d, "df_m5", "1");
        api->set_param(d, "df_c7", "12");                 /* VELOCITY -> TEMPO */
        api->set_param(d, "df_jump", "3"); api->set_param(d, "df_strike", "6 0.8");   /* (a pad sticks, a strike doesn't) */
        api->set_param(d, "df_cutoff", "0.4");
        render(d, 400, NULL);                             /* (the voice dies away) */
        fake_bpm = 120.0f;
        int seen = 0, last = -1;
        for (int b = 0; b < 1400; b++) {                  /* ~4 s of a running song: the steps go round */
            fake_beat = b * 128.0 / 44100.0 * 2.0;
            render(d, 1, NULL);
            int pos = atoi(get(d, "df_pos"));
            if (pos != last) { seen |= 1 << pos; last = pos; }
        }
        fake_beat = -1.0;
        CHECK(seen == 0xEF, "the song running: every step but the muted 5th (0x%x)", seen);
        static char st[8192]; snprintf(st, sizeof st, "%s", get(d, "state"));
        void *e = api->create_instance(".", "");
        api->set_param(e, "state", st);
        CHECK(!strcmp(get(e, "engine"), "dfam") && fabs(atof(get(e, "df_p3")) - 0.6) < 1e-3 && fabs(atof(get(e, "df_v2")) - 0.25) < 1e-3
              && atoi(get(e, "df_m5")) == 1 && atoi(get(e, "df_c7")) == 12 && atoi(get(e, "df_start")) == 3 && fabs(atof(get(e, "df_cutoff")) - 0.4) < 1e-3,
              "the DFAM's state comes back (engine %s, p3 %s, c7 %s)", get(e, "engine"), get(e, "df_p3"), get(e, "df_c7"));
        api->set_param(e, "state", "moono=8;cutoff=0.5");
        CHECK(!strcmp(get(e, "engine"), "moono") && atoi(get(e, "df_c7")) == -1 && atoi(get(e, "df_start")) == 0, "a Moono sound: Moono, no cables");
        /* a DFAM sound saved before 9 (its steps up from the VCO's pitch): centred, twice the spread, each step where it was */
        api->set_param(e, "state", "moono=8;engine=dfam;df_range=0.5;df_p1=0;df_p2=0.5;df_p3=1");
        CHECK(fabs(atof(get(e, "df_range")) - 5.0 / 9.0) < 1e-3 && fabs(atof(get(e, "df_p1")) - 0.5) < 1e-3
              && fabs(atof(get(e, "df_p2")) - 0.75) < 1e-3 && fabs(atof(get(e, "df_p3")) - 1.0) < 1e-3,
              "an old DFAM sound's steps (range %s, p %s %s %s)", get(e, "df_range"), get(e, "df_p1"), get(e, "df_p2"), get(e, "df_p3"));
        api->set_param(e, "state", "moono=9;engine=dfam;df_range=0.5;df_p1=0.25");
        CHECK(fabs(atof(get(e, "df_range")) - 0.5) < 1e-3 && fabs(atof(get(e, "df_p1")) - 0.25) < 1e-3, "a 9 sound: as saved");
        api->destroy_instance(d); api->destroy_instance(e);
    }

    /* MIDI CC: every control on its own CC, none reserved; Move's own MIDI is ignored */
    {
        const char *mp = get(in, "cc_map");
        CHECK(mp && mp[0] == '[', "cc_map");
        static char map[4096]; snprintf(map, sizeof map, "%s", mp);
        int seen[128] = { 0 }, count = 0;
        for (const char *c = map; (c = strchr(c, '[')) != NULL; c++) {
            int cc; char key[32];
            if (sscanf(c, "[%d,\"%31[^\"]\"]", &cc, key) != 2) continue;
            count++;
            CHECK(cc > 0 && cc < 120 && !seen[cc], "cc %d once", cc);
            CHECK(cc != 1 && cc != 7 && cc != 10 && !(cc >= 64 && cc <= 78) && !(cc >= 41 && cc <= 48), "cc %d (%s) is not reserved", cc, key);
            seen[cc] = 1;
            CHECK(get(in, key) != NULL, "cc %d's control %s exists", cc, key);
        }
        int controls = 0;
        for (int i = 0; i < (int)(sizeof KEYS / sizeof KEYS[0]); i++) controls++;
        CHECK(count == controls, "every control has a CC (%d of %d)", count, controls);

        uint8_t m[3] = { 0xB0, 14, 0 };
        api->set_param(in, "preset", "0"); classic(in);
        m[2] = 127; api->on_midi(in, m, 3, MOVE_MIDI_SOURCE_EXTERNAL);
        CHECK(fabs(atof(get(in, "cutoff")) - 10.0) < 0.01, "CC 14 = 127: cutoff 10 (%s)", get(in, "cutoff"));
        m[2] = 0; api->on_midi(in, m, 3, MOVE_MIDI_SOURCE_INTERNAL);
        CHECK(fabs(atof(get(in, "cutoff")) - 10.0) < 0.01, "Move's own MIDI leaves it (%s)", get(in, "cutoff"));
        m[1] = 58; m[2] = 127; api->on_midi(in, m, 3, MOVE_MIDI_SOURCE_EXTERNAL);
        m[1] = 59; api->on_midi(in, m, 3, MOVE_MIDI_SOURCE_EXTERNAL);
        CHECK(atof(get(in, "comp")) > 9.99 && strstr(get(in, "state"), ";colr=0;"), "CC 58 = 127: COMP 10 (%s); CC 59 (COLR, gone): nothing", get(in, "comp"));
        api->set_param(in, "comp", "0");
        m[1] = 18; m[2] = 64; api->on_midi(in, m, 3, MOVE_MIDI_SOURCE_EXTERNAL);
        CHECK(fabs(atof(get(in, "osc2_tune"))) < 0.001, "CC 18 = 64: Osc 2 in unison (%s)", get(in, "osc2_tune"));
        m[2] = 127; api->on_midi(in, m, 3, MOVE_MIDI_SOURCE_EXTERNAL);
        CHECK(fabs(atof(get(in, "osc2_tune")) - 24.0) < 0.001, "CC 18 = 127: +24 (%s)", get(in, "osc2_tune"));
        m[1] = 85; m[2] = 64; api->on_midi(in, m, 3, MOVE_MIDI_SOURCE_EXTERNAL);
        CHECK(fabs(atof(get(in, "lfo_fade"))) < 0.001, "CC 85 = 64: no fade (%s)", get(in, "lfo_fade"));
        m[1] = 112; m[2] = 127; api->on_midi(in, m, 3, MOVE_MIDI_SOURCE_EXTERNAL);
        CHECK(!strcmp(get(in, "sub_wave"), "5"), "CC 112 = 127: the last sub wave (%s)", get(in, "sub_wave"));
        m[1] = 45; m[2] = 127; api->on_midi(in, m, 3, MOVE_MIDI_SOURCE_EXTERNAL);
        CHECK(fabs(atof(get(in, "macro5_v")) - 5.0) < 0.01, "CC 45 = 127: VEL> 5 full (%s)", get(in, "macro5_v"));
        m[2] = 64; api->on_midi(in, m, 3, MOVE_MIDI_SOURCE_EXTERNAL);
        m[1] = 41; m[2] = 64; api->on_midi(in, m, 3, MOVE_MIDI_SOURCE_EXTERNAL);
        CHECK(fabs(atof(get(in, "macro1_v"))) < 1e-6, "CC 41 = 64: BRIT centred (%s)", get(in, "macro1_v"));
        m[2] = 127; api->on_midi(in, m, 3, MOVE_MIDI_SOURCE_EXTERNAL);
        CHECK(fabs(atof(get(in, "macro1_v")) - 5.0) < 1e-6, "CC 41 = 127: BRIT full (%s)", get(in, "macro1_v"));
        api->set_param(in, "preset", "0"); classic(in);
    }

    /* the LFO: Elektron trigger modes, and tempo sync */
    {
        api->set_param(in, "preset", "0"); classic(in);
        api->set_param(in, "lfo_wave", "Saw");                  /* rising: -1 at the start of a cycle */
        api->set_param(in, "lfo_rate", "0");                     /* 0.05 Hz: barely moves in a block */
        api->set_param(in, "lfo_trig", "Trig");
        render(in, 300, NULL);
        note(in, 48, 100); render(in, 1, NULL);
        CHECK(lfo_now(in) < -0.99f, "Trig: a note restarts the LFO (%.3f)", lfo_now(in));
        note(in, 48, 0);
        api->set_param(in, "lfo_rate", "10");                    /* 1 kHz (One: not the audio-rate path) */
        api->set_param(in, "lfo_trig", "One");
        note(in, 50, 100); render(in, 40, NULL);                 /* ~0.1 s: three cycles' time */
        float a = lfo_now(in); render(in, 10, NULL);
        CHECK(fabsf(lfo_now(in) - a) < 1e-4f, "One: stopped after a cycle (%.3f, %.3f)", a, lfo_now(in));
        note(in, 50, 0);
        api->set_param(in, "lfo_trig", "Half");
        note(in, 52, 100); render(in, 40, NULL);
        CHECK(fabsf(lfo_now(in)) < 0.02f, "Half: stopped half way up the saw (%.3f)", lfo_now(in));
        note(in, 52, 0);
        api->set_param(in, "lfo_trig", "Hold");
        note(in, 53, 100); render(in, 1, NULL);
        a = lfo_now(in); render(in, 7, NULL);
        CHECK(fabsf(lfo_now(in) - a) < 1e-6f, "Hold: frozen at the note (%.3f, %.3f)", a, lfo_now(in));
        note(in, 53, 0);
        /* Tempo: Rate picks a division; with the transport running the phase is the beat's */
        api->set_param(in, "lfo_trig", "Free");
        api->set_param(in, "lfo_sync", "Tempo");
        api->set_param(in, "lfo_rate", "3.7");                   /* division 4 of 11: 1/4, one beat */
        fake_bpm = 120.0f;
        fake_beat = 3.25; render(in, 1, NULL);
        CHECK(fabsf(lfo_now(in) - (-0.5f)) < 0.03f, "Tempo: a quarter into the beat, saw at -0.5 (%.3f)", lfo_now(in));
        fake_beat = 7.75; render(in, 1, NULL);
        CHECK(fabsf(lfo_now(in) - 0.5f) < 0.03f, "Tempo: three quarters in, +0.5 (%.3f)", lfo_now(in));
        fake_beat = -1.0;
        api->set_param(in, "preset", "0"); classic(in);
    }

    /* the LFO at audio rate (free, fast): FM sidebands on the pitch, around the note at the LFO's rate;
     * Tempo-synced rates stay divisions (user 2026-12-12) */
    {
        static float x[128 * 200];
        double side[2], f0 = 220;
        for (int on = 0; on < 2; on++) {
            api->set_param(in, "preset", "0"); classic(in); api->set_param(in, "age", "0");
            api->set_param(in, "osc1_wave", "Saw"); api->set_param(in, "osc2_lvl", "0"); api->set_param(in, "sub_lvl", "0"); api->set_param(in, "noise_lvl", "0");
            api->set_param(in, "cutoff", "10"); api->set_param(in, "a_sustain", "10"); api->set_param(in, "lfo_trig", "Free");
            api->set_param(in, "lfo_wave", "Tri"); api->set_param(in, "lfo_sync", "Time"); api->set_param(in, "lfo_rate", "10");
            api->set_param(in, "lfo_pitch", on ? "10" : "0");   /* an octave: a clear FM index at 1 kHz */
            note(in, 57, 100); render(in, 50, NULL);
            grab(in, 200, x);
            {                                                  /* the sound's loudest partial (the LFO's exponential FM moves it up a little) */
                double best = 0;
                for (double f = 20; f < 3000; f += 1) { double v = tone_at(x, 128 * 200, f); if (v > best) { best = v; f0 = f; } }
            }
            side[on] = tone_at(x, 128 * 200, f0 + 1000.0);    /* the first upper sideband */
            note(in, 57, 0); render(in, 1000, NULL);
        }
        CHECK(side[1] > side[0] * 4.0, "audio-rate LFO: FM sideband 1 kHz above the loudest partial (%.0f Hz: %.4f with, %.4f without)", f0 + 1000, side[1], side[0]);
        printf("audio-rate LFO: loudest partial %.0f Hz, sideband %.0f Hz %.4f with, %.4f without\n", f0, f0 + 1000, side[1], side[0]);
        api->set_param(in, "preset", "0"); classic(in);
    }

    /* macros: factory BRIT LEN THIK VEL> on 1-4; Delta offsets the sound without saving into it,
     * Absolute writes its targets; definitions and knobs survive state; presets bring the factory
     * set back; a bare key (0.6) is that control's whole range; Delete's "default" */
    {
        api->set_param(in, "preset", "0"); classic(in);
        CHECK(!strncmp(get(in, "macro1"), "d|BRIT|cutoff:3", 15), "macro1 = %s", get(in, "macro1"));
        CHECK(!strcmp(get(in, "macro4"), "") && !strcmp(get_copy(in, "macro5"), "v|VEL>|contour"), "factory 4, 5: '%s'", get(in, "macro4"));
        CHECK(fabs(atof(get(in, "macro1_v"))) < 1e-6, "BRIT starts centred (%s)", get(in, "macro1_v"));

        /* Delta: BRIT full right = cutoff +3 in the engine, the sound itself unchanged */
        api->set_param(in, "macro1_v", "5");
        CHECK(fabs(atof(get(in, "cutoff")) - 5.5) < 0.01, "BRIT changed the saved cutoff (%s)", get(in, "cutoff"));
        CHECK(fabs(atof(get(in, "live:cutoff")) - 8.5) < 0.01, "BRIT +5: engine cutoff %s", get(in, "live:cutoff"));
        api->set_param(in, "cutoff", "6");               /* turning the control under a macro: still offset */
        CHECK(fabs(atof(get(in, "live:cutoff")) - 9.0) < 0.01, "cutoff under BRIT: %s", get(in, "live:cutoff"));
        api->set_param(in, "macro1_v", "-5");
        CHECK(fabs(atof(get(in, "live:cutoff")) - 3.0) < 0.01 && fabs(atof(get(in, "live:emphasis")) - 3.0) < 0.01,
              "BRIT -5: cutoff %s", get(in, "live:cutoff"));
        /* THIK is gone (2026-12-14): knob 3 is none, and an old sound's THIK loads as none */
        CHECK(!strcmp(get(in, "macro3"), ""), "no THIK: '%s'", get(in, "macro3"));
        api->set_param(in, "macro3_v", "5");
        CHECK(fabs(atof(get(in, "live:osc2_tune"))) < 1e-3, "knob 3 does nothing (%s)", get(in, "live:osc2_tune"));

        /* the state keeps the sound as set and the knobs; reloading gives the same engine */
        static char st[8192];
        snprintf(st, sizeof st, "%s", get(in, "state"));
        CHECK(strstr(st, ";cutoff=0.6;") != NULL, "state saved the offset cutoff: %s", st);
        api->set_param(in, "preset", "2");
        CHECK(fabs(atof(get(in, "macro1_v"))) < 1e-6 && !strcmp(get_copy(in, "live:cutoff"), get(in, "cutoff")), "a preset kept BRIT turned");
        api->set_param(in, "state", st);
        CHECK(fabs(atof(get(in, "macro1_v")) + 5.0) < 0.01 && fabs(atof(get(in, "live:cutoff")) - 3.0) < 0.01,
              "BRIT lost in state (%s)", get(in, "macro1_v"));

        /* the set is fixed: 1-3 BRIT LEN THIK, 5 VEL>, 7 KEY>, 4 6 8 none; only VEL>/KEY>'s control changes */
        CHECK(!strcmp(get(in, "macro4"), "") && !strcmp(get(in, "macro5"), "v|VEL>|contour") && !strcmp(get(in, "macro7"), "k|KEY>|emphasis"),
              "the fixed set: 4 '%s'", get(in, "macro4"));
        CHECK(!strcmp(get(in, "macro6"), "") && !strcmp(get_copy(in, "macro8"), ""), "6, 8 none: '%s'", get(in, "macro6"));
        api->set_param(in, "macro1", "a|X|drive:0:10");
        CHECK(!strncmp(get(in, "macro1"), "d|BRIT|", 7), "BRIT can't be redefined: %s", get(in, "macro1"));
        api->set_param(in, "macro4", "v|VEL>|contour");
        CHECK(!strcmp(get(in, "macro4"), ""), "4 stays empty: %s", get(in, "macro4"));
        api->set_param(in, "macro6", "v|VEL>|pitch");
        CHECK(!strcmp(get(in, "macro6"), ""), "6 stays empty: %s", get(in, "macro6"));
        api->set_param(in, "macro5", "v|VEL>|pitch");
        CHECK(!strcmp(get(in, "macro5"), "v|VEL>|pitch"), "VEL> to Tune: %s", get(in, "macro5"));
        api->set_param(in, "macro5", "cutoff");
        CHECK(!strcmp(get(in, "macro5"), "v|VEL>|pitch"), "VEL> refuses cutoff, keeps Tune: %s", get(in, "macro5"));
        api->set_param(in, "macro5", "osc2_ffm");
        CHECK(!strcmp(get(in, "macro5"), "v|VEL>|osc2_ffm"), "VEL> to filter FM: %s", get(in, "macro5"));
        api->set_param(in, "lfo_dest", "Filter FM");
        CHECK(!strcmp(get(in, "lfo_dest"), "11"), "LFO> to filter FM, last on the list: %s", get(in, "lfo_dest"));
        api->set_param(in, "lfo_dest", "Age");
        CHECK(!strcmp(get(in, "lfo_dest"), "14"), "LFO> to Age: %s", get(in, "lfo_dest"));
        api->set_param(in, "lfo_dest", "Delay L:R");
        CHECK(!strcmp(get(in, "lfo_dest"), "15"), "LFO> to Delay L:R: %s", get(in, "lfo_dest"));
        for (int sync = 0; sync < 2; sync++) {   /* it moves the left echo, not the right, nor the knob */
            static moono_t lm; float q[MP_COUNT], o[128], lo = 9.0f, hi = 0.0f, r0 = 0.0f, dr = 0.0f;
            moono_init(&lm, 44100.0f, 1);
            moono_set(&lm, MP_LFO_DEST, 15.0f); moono_set(&lm, MP_LFO_AMT, 1.0f); moono_set(&lm, MP_LFO_RATE, 0.6f); moono_set(&lm, MP_DLY_SYNC, (float)sync);
            moono_note_on(&lm, 48, 100);
            for (int b = 0; b < 1400; b++) {
                float tl, tr; moono_render(&lm, o, 128); moono_delay_times(moono_fx_params(&lm, q), 120.0f, &tl, &tr);
                if (!b) r0 = tr;
                dr = fmaxf(dr, fabsf(tr - r0)); lo = fminf(lo, tl / tr); hi = fmaxf(hi, tl / tr);
            }
            CHECK(lo < 0.6f && hi > 1.8f && dr < 1e-6f && lm.p[MP_DLY_SPACE] == 0.5f, "LFO> on L:R, %s: %.2f .. %.2f, right moved %.4f", sync ? "tempo" : "time", lo, hi, dr);
        }
        api->set_param(in, "lfo_dest", "0");
        api->set_param(in, "mod_dest", "Filter FM");
        CHECK(!strcmp(get(in, "mod_dest"), "12"), "MOD> to filter FM: %s", get(in, "mod_dest"));
        api->set_param(in, "mod_dest", "0");
        api->set_param(in, "macro5", "f_decay");
        CHECK(!strcmp(get(in, "macro5"), "v|VEL>|f_decay"), "VEL> to filter decay: %s", get(in, "macro5"));
        api->set_param(in, "macro7", "a_decay");
        CHECK(!strcmp(get(in, "macro7"), "k|KEY>|a_decay"), "KEY> to amp decay: %s", get(in, "macro7"));
        api->set_param(in, "macro7", "factory");
        api->set_param(in, "macro5", "factory");
        api->set_param(in, "macro7", "v|VEL>|drive");
        CHECK(!strcmp(get(in, "macro7"), "k|KEY>|emphasis"), "KEY> stays KEY>: %s", get(in, "macro7"));
        api->set_param(in, "macro7", "glide");
        CHECK(!strcmp(get(in, "macro7"), "k|KEY>|glide"), "KEY> 7 to glide: %s", get(in, "macro7"));
        api->set_param(in, "macro7", "factory");
        CHECK(!strcmp(get(in, "macro7"), "k|KEY>|emphasis"), "factory: %s", get(in, "macro7"));

        /* VEL>: full velocity = as set; softer notes pushed away, up to half ENV's range (+2.5 of 5), at once */
        api->set_param(in, "macro1_v", "0");                         /* (BRIT, left at -5 above, off ENV) */
        api->set_param(in, "contour", "4");
        api->set_param(in, "macro5_v", "2.5");                       /* (the whole range at 5) */
        note(in, 48, 127); render(in, 4, NULL);
        CHECK(fabs(atof(get(in, "live:contour")) - 4.0) < 0.01 && fabs(atof(get(in, "contour")) - 4.0) < 0.01,
              "VEL> full velocity: ENV as set, %s (%s)", get(in, "live:contour"), get(in, "contour"));
        note(in, 48, 0); note(in, 50, 64); render(in, 4, NULL);
        CHECK(fabs(atof(get(in, "live:contour")) - (4.0 + 5.0 * (64.0 / 127 - 1))) < 0.01, "VEL> 64: ENV %s (lower)", get(in, "live:contour"));
        note(in, 50, 0);
        api->set_param(in, "macro5", "pitch");
        api->set_param(in, "macro5_v", "-2.5");                      /* VEL> on Tune, -2.5 */
        note(in, 48, 64); render(in, 4, NULL);
        /* (on a pitch the amount is squared: -2.5 is a quarter of the 48 st, not half) */
        CHECK(fabs(atof(get(in, "live:pitch")) - 12.0 * (1 - 64.0 / 127)) < 0.01, "VEL> -2.5, velocity 64: Tune %s st (up, squared)", get(in, "live:pitch"));
        api->set_param(in, "macro5_v", "-0.1");
        render(in, 4, NULL);
        CHECK(fabs(atof(get(in, "live:pitch")) - 48.0 * 0.0004 * (1 - 64.0 / 127)) < 0.002, "VEL> -0.1 on Tune: cents, %s st", get(in, "live:pitch"));
        note(in, 48, 0);
        api->set_param(in, "macro5_v", "0");
        api->set_param(in, "macro5", "factory");
        /* KEY>, as a Minimoog's keyboard: C1 (36) and below nothing; up from it, +2.5 = half the range
         * two octaves up (C3), a quarter one octave up */
        api->set_param(in, "emphasis", "4");
        api->set_param(in, "macro7_v", "2.5");
        note(in, 60, 100); render(in, 4, NULL);
        CHECK(fabs(atof(get(in, "live:emphasis")) - 9.0) < 0.01, "KEY> C3: RES %s", get(in, "live:emphasis"));
        note(in, 60, 0); note(in, 48, 100); render(in, 4, NULL);
        CHECK(fabs(atof(get(in, "live:emphasis")) - 6.5) < 0.01, "KEY> C2: RES %s", get(in, "live:emphasis"));
        note(in, 48, 0); note(in, 36, 100); render(in, 4, NULL);
        CHECK(fabs(atof(get(in, "live:emphasis")) - 4.0) < 0.01, "KEY> C1: RES as set, %s", get(in, "live:emphasis"));
        note(in, 36, 0); note(in, 30, 100); render(in, 4, NULL);
        CHECK(fabs(atof(get(in, "live:emphasis")) - 4.0) < 0.01, "KEY> below C1: nothing, %s", get(in, "live:emphasis"));
        note(in, 30, 0);
        api->set_param(in, "macro7_v", "0");

        /* states before the fixed set (0.8, 0.9): BRIT LEN THIK kept, VEL> on 4 moves to 5, the rest dropped */
        api->set_param(in, "state", "moono=3;cutoff=0.3;macro1=d|BRIT|cutoff:3;macro1_v=2;macro4=v|VEL>|pitch;macro4_v=3;"
                                    "macro5=a||drive:0:10;macro5_v=7;macro6=d||cutoff:2;macro6_v=4");
        CHECK(fabs(atof(get(in, "macro1_v")) - 2.0) < 0.01 && !strcmp(get_copy(in, "macro4"), "") , "0.9 state: BRIT 2, 4 empty");
        CHECK(!strcmp(get(in, "macro5"), "v|VEL>|pitch") && fabs(atof(get_copy(in, "macro5_v")) - 3.0) < 0.01, "VEL> 4 -> 5: %s", get(in, "macro5"));
        CHECK(fabs(atof(get(in, "macro6_v"))) < 0.01 && !strcmp(get_copy(in, "macro6"), ""), "custom 6 dropped (%s)", get(in, "macro6"));
        /* a 0.3 (seque) sound with VEL> on 6 and KEY> on 8: they load as none, the rest as saved */
        api->set_param(in, "state", "moono=4;cutoff=0.4;macro5=v|VEL>|drive;macro5_v=2;macro6=v|VEL>|pitch;macro6_v=3;macro8=k|KEY>|pw;macro8_v=-2");
        CHECK(!strcmp(get(in, "macro5"), "v|VEL>|drive") && !strcmp(get_copy(in, "macro6"), "") && !strcmp(get_copy(in, "macro8"), ""),
              "0.3 sound: VEL> 5 kept, 6 and 8 none (%s)", get(in, "macro5"));
        /* an old (0.6) state: macro1=cutoff, no knob values: the set as it starts */
        api->set_param(in, "state", "moono=3;cutoff=0.3;macro1=cutoff");
        CHECK(!strncmp(get(in, "macro1"), "d|BRIT|", 7) && !strncmp(get_copy(in, "macro2"), "d|LEN|", 6), "0.6 state: %s", get(in, "macro1"));
        CHECK(fabs(atof(get(in, "cutoff")) - (3.0 - 2.0 * (0.33 + 0.33 * 0.33 * 0.33))) < 0.01,
              "0.6 state cutoff %s (lowered for C1 keytracking at the default 33 %%)", get(in, "cutoff"));

        api->set_param(in, "cutoff", "1.5");
        api->set_param(in, "cutoff", "default");
        CHECK(fabs(atof(get(in, "cutoff")) - 8.05) < 0.01, "cutoff default (Init's) -> %s", get(in, "cutoff"));
        /* Osc 1 and 2: the same level by default, and Delete + touch brings either back to it */
        api->set_param(in, "osc1_lvl", "3"); api->set_param(in, "osc2_lvl", "9.5");
        api->set_param(in, "osc1_lvl", "default"); api->set_param(in, "osc2_lvl", "default");
        CHECK(fabs(atof(get(in, "osc1_lvl")) - 8.0) < 0.01 && fabs(atof(get_copy(in, "osc2_lvl")) - 8.0) < 0.01,
              "osc levels default: %s, %s", get(in, "osc1_lvl"), get_copy(in, "osc2_lvl"));
        api->set_param(in, "quality", "0");
        api->set_param(in, "quality", "default");
        CHECK(!strcmp(get(in, "quality"), "1"), "quality default -> %s", get(in, "quality"));
        const char *names = get(in, "preset_names");
        CHECK(names && strstr(names, "Init|Long Pluck|Round Bass|"), "preset_names %s", names ? names : "(null)");
        api->set_param(in, "preset", "0"); classic(in);
    }

    /* garbage values must be refused: NaN once stuck in the filter and silenced the device */
    {
        api->set_param(in, "preset", "1");
        const char *bad[] = { "nan", "NaN", "inf", "-inf", "", "null", "1e40" };
        for (size_t k = 0; k < sizeof KEYS / sizeof *KEYS; k++)
            for (size_t b = 0; b < sizeof bad / sizeof *bad; b++) api->set_param(in, KEYS[k], bad[b]);
        for (size_t k = 0; k < sizeof KEYS / sizeof *KEYS; k++) {
            const char *v = get(in, KEYS[k]);
            CHECK(!strstr(v, "nan") && !strstr(v, "inf"), "%s reads back %s after garbage", KEYS[k], v);
        }
        api->set_param(in, "preset", "1");
        note(in, 48, 100);
        int pk = render(in, 200, NULL);
        note(in, 48, 0);
        CHECK(pk > 1000, "silent after garbage values (peak %d)", pk);
    }
#ifndef USE_DLOPEN
    /* and if the engine ever does go non-finite, it must recover by itself */
    {
        static moono_t m;
        static float buf[4096];
        moono_init(&m, 44100.0f, 7);
        moono_note_on(&m, 48, 100);
        moono_render(&m, buf, 512);
        m.st[0] = NAN; m.s_cut = NAN;
        moono_render(&m, buf, 4096);
        int bad = 0; float pk = 0;
        for (int i = 0; i < 4096; i++) { if (!isfinite(buf[i])) bad++; if (i > 2048 && fabsf(buf[i]) > pk) pk = fabsf(buf[i]); }
        CHECK(bad == 0 && pk > 0.01f, "no recovery from a NaN in the filter (%d bad samples, peak %.3f)", bad, pk);
    }
    /* Note Priority (Mono): Low: a higher note pressed over a held low one doesn't speak (no pitch, no
     * new attack); let the low one go and it does. High: the reverse. Last: the newest, as before */
    {
        static moono_t m;
        moono_init(&m, 44100.0f, 7);
        m.p[MP_PRIO] = 1.0f;
        moono_note_on(&m, 48, 100);
        const int st = m.aenv.stage;
        moono_note_on(&m, 60, 100);
        CHECK(m.pitch_target == 48.0f && moono_sounding_note(&m) == 48, "Low: 48 held, 60 pressed: 48 sounds (%.0f)", m.pitch_target);
        CHECK(m.aenv.stage == st, "Low: the higher note no new attack");
        moono_note_on(&m, 43, 100);
        CHECK(m.pitch_target == 43.0f, "Low: a lower one takes over (%.0f)", m.pitch_target);
        moono_note_off(&m, 43); moono_note_off(&m, 48);
        CHECK(m.pitch_target == 60.0f, "Low: the low ones let go: 60 (%.0f)", m.pitch_target);
        moono_all_notes_off(&m);
        m.p[MP_PRIO] = 2.0f;
        moono_note_on(&m, 60, 100); moono_note_on(&m, 48, 100);
        CHECK(m.pitch_target == 60.0f, "High: 60 held, 48 pressed: 60 (%.0f)", m.pitch_target);
        moono_all_notes_off(&m);
        m.p[MP_PRIO] = 0.0f;
        moono_note_on(&m, 60, 100); moono_note_on(&m, 48, 100);
        CHECK(m.pitch_target == 48.0f, "Last: the newest (%.0f)", m.pitch_target);
        moono_all_notes_off(&m);
    }
    /* Amp Loop: held, the amp envelope attacks and decays again and again (sustain 0: repeating
     * plucks); off, one; let go, it releases */
    {
        static moono_t m;
        static float buf[44100];
        for (int lp = 0; lp < 2; lp++) {
            moono_init(&m, 44100.0f, 7);
            moono_set(&m, MP_A_ATTACK, 0.2f); moono_set(&m, MP_A_DECAY, 0.3f); moono_set(&m, MP_A_SUSTAIN, 0.0f);
            moono_set(&m, MP_A_LOOP, (float)lp);
            moono_note_on(&m, 48, 100);
            int peaks = 0, up = 0; float prev = 0;
            for (int b = 0; b < 44100; b += 64) {
                moono_render(&m, buf, 64);
                const float v = m.aenv.v;
                if (v > prev + 1e-5f) up = 1; else if (up && v < prev && prev > 0.9f) { peaks++; up = 0; }
                prev = v;
            }
            if (lp) CHECK(peaks >= 4, "Amp Loop on: a second held, the attack again and again (%d)", peaks);
            else CHECK(peaks == 1, "Amp Loop off: one attack (%d)", peaks);
            moono_note_off(&m, 48);
            CHECK(m.aenv.stage == 3, "let go: it releases");
        }
    }
    /* the FX page's COMP and COLR (mglue): off = untouched; COMP keeps the level; a pluck's front a
     * touch proud at most; COLR: iron on a bass note, hardly any on a high one */
    {
        static mglue_t g;
        static float a[44100 * 2], b[44100 * 2];
        const int n = 44100 * 2;
        for (int i = 0; i < n; i++) {                     /* plucks: 1 ms up, decaying, 4 a second */
            int k = i % 11025; float env = (k < 44 ? k / 44.0f : expf(-(k - 44) / 4000.0f));
            a[i] = 0.4f * env * sinf(2 * 3.14159265f * 220.0f * i / 44100.0f);
        }
        memcpy(b, a, sizeof a); mglue_init(&g, 44100.0f);
        for (int i = 0; i < n; i += 128) mglue_process(&g, 0.0f, 0.0f, 0.0f, b + i, 128);
        CHECK(!memcmp(a, b, sizeof a), "COMP 0, COLR 0: untouched");
        memcpy(b, a, sizeof a); mglue_init(&g, 44100.0f);
        for (int i = 0; i < n; i += 128) mglue_process(&g, 1.0f, 0.0f, 0.0f, b + i, 128);
        double ra = 0, rb = 0; float proud = -99;
        for (int i = 44100; i < n; i++) {
            ra += a[i] * a[i]; rb += b[i] * b[i];
            if (fabsf(a[i]) > 0.05f) { float d = 20 * log10f(fabsf(b[i]) / fabsf(a[i])); if (d > proud) proud = d; }
        }
        float lv = (float)(10 * log10(rb / ra));
        CHECK(fabsf(lv) < 3.0f, "COMP 10 keeps a pluck's level (%.1f dB)", lv);
        CHECK(proud < 4.5f, "nothing more than 4 dB over the dry sound (%.1f dB)", proud);
        float res[2];
        for (int t = 0; t < 2; t++) {
            const float hz = t ? 1000.0f : 55.0f;
            for (int i = 0; i < n; i++) a[i] = 0.5f * sinf(2 * 3.14159265f * hz * i / 44100.0f);
            memcpy(b, a, sizeof a); mglue_init(&g, 44100.0f);
            for (int i = 0; i < n; i += 128) mglue_process(&g, 0.0f, 1.0f, 0.0f, b + i, 128);
            double num = 0, den = 0, gg; for (int i = 44100; i < n; i++) { num += b[i] * a[i]; den += a[i] * a[i]; }
            gg = num / den; num = 0; for (int i = 44100; i < n; i++) { double r = b[i] - gg * a[i]; num += r * r; }
            res[t] = (float)(10 * log10(num / (gg * gg * den) + 1e-20));
        }
        CHECK(res[0] > -30.0f && res[0] > res[1] + 15.0f, "COLR: a bass note's iron (%.1f dB) far above a high one's (%.1f dB)", res[0], res[1]);
    }
    /* an accent landing on a soft note still releasing: the level glides, no step (it clicked) */
    {
        static moono_t m;
        static float buf[8192];
        moono_init(&m, 44100.0f, 7);
        moono_snap(&m, MP_VEL_AMP, 1.0f); moono_snap(&m, MP_A_ATTACK, 0.0f); moono_snap(&m, MP_A_RELEASE, 0.6f);
        moono_snap(&m, MP_CUTOFF, 0.3f);    /* dark: the waveform is smooth, a step would stand out */
        moono_note_on(&m, 57, 30); moono_render(&m, buf, 4096); moono_note_off(&m, 57);
        moono_render(&m, buf, 64);
        moono_note_on(&m, 69, 127); moono_render(&m, buf, 4096);
        float worst = 0, typ = 0;
        for (int i = 2; i < 4096; i++) {
            float d2 = fabsf(buf[i] - 2 * buf[i - 1] + buf[i - 2]);
            if (i < 400) { if (d2 > worst) worst = d2; } else if (d2 > typ) typ = d2;
        }
        CHECK(worst < 2.0f * typ, "an accent on a releasing note steps (kink %.4f, steady %.4f)", worst, typ);
    }
#endif

    /* CPU, the way render_block is called on the device; the module's own readout too */
    for (int q = 0; q < 2; q++) {
        api->set_param(in, "preset", "1");
        api->set_param(in, "quality", q ? "1" : "0");
        struct timespec t0, t1;
        int blocks = 6000;
        clock_gettime(CLOCK_MONOTONIC, &t0);
        for (int b = 0; b < blocks; b += 40) { note(in, 36 + (b / 40) % 12, 100); render(in, 30, NULL); note(in, 36 + (b / 40) % 12, 0); render(in, 10, NULL); }
        clock_gettime(CLOCK_MONOTONIC, &t1);
        double us = ((t1.tv_sec - t0.tv_sec) * 1e6 + (t1.tv_nsec - t0.tv_nsec) / 1e3) / blocks;
        printf("quality %-6s %6.2f us per block (%.2f %% of %.0f us); module's CPU readout %s %%\n",
               q ? "High" : "Normal", us, 100 * us / 2902.5, 2902.5, get(in, "cpu") ? get(in, "cpu") : "?");
    }

    /* velocity darkens the filter with Contour at 0 too; none with Vel>Filt at 0 */
    {
        static float a[128 * 100], b[128 * 100];
        double br[4];
        static char saved[8192];
        snprintf(saved, sizeof saved, "%s", get(in, "state"));
        for (int r = 0; r < 2; r++) {
            api->set_param(in, "preset", "0"); classic(in); api->set_param(in, "age", "0"); api->set_param(in, "noise_lvl", "0"); api->set_param(in, "lfo_amt", "0");
            api->set_param(in, "cutoff", "6"); api->set_param(in, "contour", "0");
            api->set_param(in, "vel_filt", r ? "10" : "0");
            api->set_param(in, "vel_amp", "0");               /* (level changes the drive: its own tone) */
            api->set_param(in, "glide", "0");
            render(in, 400, NULL);                            /* (settled) */
            note(in, 40, 127); render(in, 200, NULL); note(in, 40, 0); render(in, 400, NULL);   /* (a first note: no glide into the measured ones) */
            note(in, 40, 127); render(in, 200, NULL); grab(in, 100, a); note(in, 40, 0); render(in, 400, NULL);
            note(in, 40, 30);  render(in, 200, NULL); grab(in, 100, b); note(in, 40, 0); render(in, 400, NULL);
            br[r * 2] = bright(a, 12800); br[r * 2 + 1] = bright(b, 12800);
        }
        printf("velocity > filter: off %.3f / %.3f, full %.3f / %.3f\n", br[0], br[1], br[2], br[3]);
        CHECK(fabs(br[1] / br[0] - 1) < 0.05, "Vel>Filt 0 still moved the filter (%.3f -> %.3f)", br[0], br[1]);
        CHECK(br[3] < br[2] * 0.8, "a soft note is not darker at Vel>Filt full (%.3f -> %.3f)", br[2], br[3]);
        CHECK(fabs(br[2] / br[0] - 1) < 0.05, "full velocity changed with Vel>Filt (%.3f -> %.3f)", br[0], br[2]);
        api->set_param(in, "state", saved); render(in, 400, NULL);
    }

    /* Osc Reset: every note starts its oscillators at the same point, so two notes' attacks match;
     * off, free-running, they differ. (Notes 2 and 3: both after a note, the same history.) */
    {
        static int16_t a[3][256 * 4];
        double dsum[2];
        for (int on = 0; on < 2; on++) {
            api->set_param(in, "preset", "0"); classic(in); api->set_param(in, "age", "0");
            api->set_param(in, "env_reset", "1"); api->set_param(in, "f_reset", "1");
            api->set_param(in, "osc_reset", on ? "1" : "0");
            render(in, 100, NULL);
            for (int n = 0; n < 3; n++) {
                note(in, 45, 100);
                for (int b = 0; b < 4; b++) api->render_block(in, a[n] + 256 * b, 128);
                note(in, 45, 0); render(in, 300 + 37 * n, NULL);   /* (uneven gaps: free phases land elsewhere) */
            }
            double d = 0; for (int i = 0; i < 256 * 4; i++) d += abs(a[1][i] - a[2][i]);
            dsum[on] = d / 1024.0;
        }
        printf("osc reset: notes 2 vs 3 differ by %.1f a sample off, %.1f on\n", dsum[0], dsum[1]);
        CHECK(dsum[1] < 30.0 && dsum[0] > 300.0, "Osc Reset: attacks the same with it, not without (%.1f %.1f)", dsum[1], dsum[0]);
        api->set_param(in, "osc_reset", "0"); api->set_param(in, "env_reset", "0"); api->set_param(in, "f_reset", "0");
    }

    /* Voice: Mono plays the newest note; Duo the two (lower on Osc 1, higher on Osc 2), one let go:
     * both back on the other; Para: one let go, its oscillator fades, the other plays on; all let
     * go: the amp releases (C3 130.8 Hz, G3 196 Hz) */
    {
        static float a[128 * 60];
        const double C3 = 130.81, G3 = 196.0;
        double lv[3][4];
        for (int mode = 0; mode < 3; mode++) {
            api->set_param(in, "preset", "0"); api->set_param(in, "age", "0"); api->set_param(in, "dly_mix", "0");
            api->set_param(in, "a_release", "3"); api->set_param(in, "glide", "0");
            midi3(in, 0xE0, 0, 0x40);                                  /* (bend centred: an earlier test leaves it up) */
            char mv[4]; snprintf(mv, sizeof mv, "%d", mode); api->set_param(in, "voice", mv);
            render(in, 200, NULL);
            note(in, 48, 110); render(in, 40, NULL); note(in, 55, 110); render(in, 60, NULL);
            grab(in, 60, a); lv[mode][0] = tone_at(a, 128 * 60, C3); lv[mode][1] = tone_at(a, 128 * 60, G3);
            note(in, 48, 0); render(in, 150, NULL);                     /* C3 let go, G3 held */
            grab(in, 60, a); lv[mode][2] = tone_at(a, 128 * 60, C3); lv[mode][3] = tone_at(a, 128 * 60, G3);
            note(in, 55, 0); render(in, 600, NULL);
            int tail = render(in, 10, NULL);
            CHECK(tail < 3, "voice %d: silent after both let go (%d)", mode, tail);
            printf("voice %s: C3+G3 held: C3 %.4f G3 %.4f; G3 alone: C3 %.4f G3 %.4f\n", mode == 0 ? "Mono" : mode == 1 ? "Duo " : "Para",
                   lv[mode][0], lv[mode][1], lv[mode][2], lv[mode][3]);
        }
        CHECK(lv[0][0] < lv[0][1] * 0.05, "Mono: the newest note only (C3 %.4f G3 %.4f)", lv[0][0], lv[0][1]);
        CHECK(lv[1][0] > lv[1][1] * 0.3 && lv[1][1] > lv[1][0] * 0.3, "Duo: both notes (C3 %.4f G3 %.4f)", lv[1][0], lv[1][1]);
        CHECK(lv[1][2] < lv[1][3] * 0.05 && lv[1][3] > lv[1][1] * 0.9, "Duo, C3 let go: both on G3 (in whatever phase they meet) (C3 %.4f G3 %.4f)", lv[1][2], lv[1][3]);
        CHECK(lv[2][0] > lv[2][1] * 0.3 && lv[2][1] > lv[2][0] * 0.3, "Para: both notes (C3 %.4f G3 %.4f)", lv[2][0], lv[2][1]);
        CHECK(lv[2][2] < lv[2][3] * 0.05 && fabs(lv[2][3] / lv[2][1] - 1) < 0.3, "Para, C3 let go: its oscillator gone, G3's as it was (C3 %.4f G3 %.4f)", lv[2][2], lv[2][3]);
        api->set_param(in, "voice", "0");
    }

    /* Filt Env Invert: the contour closes the filter from Cutoff; LFO Polarity Unipolar: the LFO
     * only opens it (a square LFO's darkest moment is the filter at rest) */
    {
        static float a[128 * 100], seg[128 * 20];
        static char saved[8192];
        snprintf(saved, sizeof saved, "%s", get(in, "state"));
        double env[3];
        for (int r = 0; r < 3; r++) {
            api->set_param(in, "preset", "0"); classic(in); api->set_param(in, "age", "0"); api->set_param(in, "vel_filt", "0"); api->set_param(in, "keytrack", "0");
            api->set_param(in, "cutoff", "6.5");                /* (room either way: to open, and to close into) */ api->set_param(in, "f_sustain", "10"); api->set_param(in, "glide", "0");
            api->set_param(in, "contour", r ? "7" : "0");
            api->set_param(in, "f_invert", r == 2 ? "1" : "0");
            render(in, 200, NULL);
            note(in, 40, 127); render(in, 300, NULL); grab(in, 100, a); note(in, 40, 0); render(in, 400, NULL);
            env[r] = bright(a, 12800);
        }
        printf("filter env invert: none %.3f, normal %.3f, inverted %.3f\n", env[0], env[1], env[2]);
        CHECK(env[1] > env[0] * 1.1 && env[2] < env[0] * 0.8, "Filt Env Invert doesn't close the filter (%.3f %.3f %.3f)", env[0], env[1], env[2]);

        double lo[2];
        for (int r = 0; r < 2; r++) {
            api->set_param(in, "preset", "0"); classic(in); api->set_param(in, "age", "0"); api->set_param(in, "vel_filt", "0");
            api->set_param(in, "cutoff", "5"); api->set_param(in, "contour", "0"); api->set_param(in, "glide", "0");
            api->set_param(in, "lfo_wave", "2"); api->set_param(in, "lfo_rate", "5"); api->set_param(in, "lfo_filt", "8");
            api->set_param(in, "lfo_pol", r ? "1" : "0");
            render(in, 200, NULL);
            note(in, 40, 127); render(in, 100, NULL);
            double mn = 1e9;
            for (int k = 0; k < 20; k++) { grab(in, 20, seg); double b = bright(seg, 128 * 20); if (b < mn) mn = b; }
            note(in, 40, 0); render(in, 400, NULL);
            lo[r] = mn;
        }
        printf("lfo polarity: darkest bipolar %.3f, unipolar %.3f\n", lo[0], lo[1]);
        CHECK(lo[1] > lo[0] * 1.3, "Unipolar LFO still closes the filter (%.3f vs %.3f)", lo[1], lo[0]);
        api->set_param(in, "state", saved); render(in, 400, NULL);
    }
    /* the delay: Mix 0 = as before (mono, dry); echoes at the time, synced to the tempo, left
     * against right by Space; full feedback sings but stays bounded; saved with the sound */
    {
        static int16_t st[2 * 44100 * 4];
        static char saved[8192];
        snprintf(saved, sizeof saved, "%s", get(in, "state"));
        int cap = 0;   /* (blocks captured so far: a note, then its release, one recording) */
        #define CAPTURE(blocks) do { for (int b = 0; b < (blocks); b++, cap++) api->render_block(in, st + 256 * cap, 128); } while (0)
        #define WIN(ch, a_s, b_s) ({ double e_ = 0; for (int i_ = (int)((a_s) * 44100); i_ < (int)((b_s) * 44100); i_++) e_ += (double)st[2 * i_ + (ch)] * st[2 * i_ + (ch)]; e_; })
        api->set_param(in, "preset", "0"); classic(in); api->set_param(in, "age", "0");
        api->set_param(in, "a_sustain", "0"); api->set_param(in, "a_decay", "1"); api->set_param(in, "a_release", "0");
        api->set_param(in, "f_sustain", "0"); render(in, 400, NULL);
        fake_bpm = 120;
        api->set_param(in, "dly_mix", "0");
        cap = 0; note(in, 60, 127); CAPTURE(10); note(in, 60, 0); CAPTURE(1190);
        int same = 1; for (int i = 0; i < 2 * 1200 * 128; i++) if (st[2 * (i / 2)] != st[2 * (i / 2) + 1]) { same = 0; break; }
        CHECK(same && WIN(0, 0.25, 1.0) < 1e3, "Mix 0: mono and dry, nothing after the note (%.0f)", WIN(0, 0.25, 1.0));
        api->set_param(in, "dly_mix", "5"); api->set_param(in, "dly_fdbk", "3");
        render(in, 1200, NULL);
        cap = 0; note(in, 60, 127); CAPTURE(10); note(in, 60, 0); CAPTURE(1190);
        double gap = WIN(0, 0.20, 0.30), echo = WIN(0, 0.32, 0.40), echo2 = WIN(0, 0.65, 0.73);
        printf("delay: before the echo %.2g, echo 1 %.2g, echo 2 %.2g\n", gap, echo, echo2);
        CHECK(echo > gap * 100 && echo2 > gap * 10 && echo2 < echo, "an echo at 330 ms, a quieter one at 660 (%.2g %.2g %.2g)", gap, echo, echo2);
        api->set_param(in, "dly_space", "5");                        /* left twice the right */
        render(in, 1500, NULL);
        cap = 0; note(in, 60, 127); CAPTURE(10); note(in, 60, 0); CAPTURE(1190);
        CHECK(WIN(1, 0.32, 0.40) > WIN(0, 0.32, 0.40) * 30 && WIN(0, 0.65, 0.73) > WIN(0, 0.32, 0.40) * 30,
              "Space full: right at 330 ms, left at 660 (%.2g %.2g)", WIN(1, 0.32, 0.40), WIN(0, 0.65, 0.73));
        api->set_param(in, "dly_space", "0"); api->set_param(in, "dly_sync", "1");
        api->set_param(in, "dly_time", "5.67");                       /* the 9th division: 1/4 */
        render(in, 1500, NULL);
        cap = 0; note(in, 60, 127); CAPTURE(10); note(in, 60, 0); CAPTURE(1190);
        CHECK(WIN(0, 0.49, 0.57) > WIN(0, 0.30, 0.45) * 100, "synced 1/4 at 120 BPM: 500 ms (%.2g %.2g)", WIN(0, 0.49, 0.57), WIN(0, 0.30, 0.45));
        api->set_param(in, "dly_fdbk", "10"); api->set_param(in, "dly_mix", "10");
        note(in, 60, 127); render(in, 10, NULL); note(in, 60, 0);
        int clip = 0, pk = render(in, 3000, &clip);
        CHECK(clip == 0 && pk > 1000, "full feedback: rings on, never clips (peak %d, %d at full scale)", pk, clip);
        CHECK(strstr(get(in, "state"), "dly_fdbk=") != NULL, "the delay is saved with the sound");
        /* Tone is centred (0 the middle); a 0.4.0 sound's Tone (0..1, dark to bright) keeps its low pass */
        api->set_param(in, "state", "moono=4;dly_tone=0.4");
        CHECK(fabs(atof(get(in, "dly_tone")) + 2.37) < 0.05, "0.4.0 Tone 0.4 -> %s (2 kHz: -2.4)", get(in, "dly_tone"));
        api->set_param(in, "state", "moono=4;dly_tone=1");
        CHECK(fabs(atof(get(in, "dly_tone")) - 5.0) < 0.01, "0.4.0 Tone 1 -> %s", get(in, "dly_tone"));
        api->set_param(in, "state", "moono=5;dly_tone=0.5");
        CHECK(fabs(atof(get(in, "dly_tone"))) < 0.01, "Tone centre: %s", get(in, "dly_tone"));
        api->set_param(in, "preset", "0"); classic(in);
        CHECK(fabs(atof(get(in, "dly_tone"))) < 0.01, "Tone's default: the centre (%s)", get(in, "dly_tone"));
        /* a saved sound's own name (the host's presets): kept in its state, shown as the preset's
         * name; a factory preset loaded: gone */
        api->set_param(in, "state", "moono=5;preset=2;cutoff=0.4;pname=My Bass");
        CHECK(!strcmp(get(in, "preset_name"), "My Bass"), "a saved sound's name: %s", get(in, "preset_name"));
        CHECK(strstr(get(in, "state"), ";pname=My Bass") != NULL, "its name in its state");
        api->set_param(in, "preset", "1");
        CHECK(strcmp(get(in, "preset_name"), "My Bass") && !strstr(get(in, "state"), "pname="), "a factory preset: its own name (%s)", get(in, "preset_name"));
#ifndef USE_DLOPEN
        /* the repeats on time: each echo's energy centred on its beat, however many passes (the
         * diffusers' own delay taken out) */
        {
            static moono_delay_t dl; static float xin[44100 * 2], ol[44100 * 2], orr[44100 * 2];
            float worst = 0.0f;
            for (int sv = 0; sv < 1; sv++) {
                float q[MP_COUNT]; memset(q, 0, sizeof q);
                q[MP_DLY_TIME] = 0.4f; q[MP_DLY_FDBK] = 0.7f; q[MP_DLY_TONE] = 0.5f; q[MP_DLY_SPACE] = 0.5f; q[MP_DLY_MIX] = 1.0f;
                moono_delay_init(&dl, 44100, 7); memset(xin, 0, sizeof xin);
                for (int k = 0; k < 64; k++) xin[k] = 0.5f * sinf(3.14159265f * k / 64);
                for (int k = 0; k < 44100 * 2; k += 128) moono_delay_process(&dl, q, 120, xin + k, NULL, ol + k, orr + k, 128);
                float tl, tr; moono_delay_times(q, 120, &tl, &tr);
                int T = (int)(tl * 44100);
                for (int e = 1; e <= 5 && (e + 1) * T < 44100 * 2; e++) {
                    double c = 0, w = 0;
                    for (int k = e * T - T / 2; k < e * T + T / 2; k++) { double en = ol[k] * ol[k] + orr[k] * orr[k]; c += en * k; w += en; }
                    float off = fabsf((float)(c / w - e * T) * 1000.0f / 44100.0f);
                    if (sv == 0 && off > worst) worst = off;
                }
            }
            CHECK(worst < 4.0f, "the repeats on time: echoes 1-5 within %.1f ms", worst);
        }
        /* Send (user 2026-12-19): MIX at the way in. Turned down after a note, its echoes ring on at their level; up after one, none of it */
        {
            static moono_delay_t dl; static float xin[44100], ol[44100], orr[44100]; double e[4] = { 0 };
            for (int c = 0; c < 4; c++) {                        /* Send 0.5 held; up then down; down then up; Blend 0.5 then 0 */
                float q[MP_COUNT]; memset(q, 0, sizeof q);
                q[MP_DLY_TIME] = 0.4f; q[MP_DLY_FDBK] = 0.5f; q[MP_DLY_TONE] = 0.5f; q[MP_DLY_SPACE] = 0.5f; q[MP_DLY_MODE] = c < 3;
                moono_delay_init(&dl, 44100, 7); memset(xin, 0, sizeof xin);
                for (int k = 0; k < 2048; k++) xin[k] = 0.3f * sinf(0.06f * k);
                for (int k = 0; k + 128 <= 44100; k += 128) {
                    const int late = k >= 4096;
                    q[MP_DLY_MIX] = c == 0 ? 0.5f : c == 2 ? (late ? 0.5f : 0.0f) : (late ? 0.0f : 0.5f);
                    moono_delay_process(&dl, q, 120, xin + k, NULL, ol + k, orr + k, 128);
                    if (late) for (int j = k; j < k + 128; j++) e[c] += ol[j] * ol[j];
                }
            }
            CHECK(e[0] > 0.1 && fabs(e[1] / e[0] - 1.0) < 0.01, "Send, MIX down after the note: its echoes ring on (%.3f)", e[1] / e[0]);
            CHECK(e[2] < 1e-4 * e[0] && e[3] < 0.01 * e[0], "Send, up after it: none of it; Blend, down: gone (%.2g, %.2g)", e[2] / e[0], e[3] / e[0]);
        }
        /* Type Dub (user 2026-12-19): the repeats last at least as long as Clean's, keep the note's lows, and full feedback stays bounded */
        {
            static moono_delay_t dl; static float xin[220500], ol[220500], orr[220500]; double lo[2][2] = { { 0 } }, all[2][2] = { { 0 } }; float pk = 0;
            for (int c = 0; c < 3; c++) {                        /* Clean; Dub; Dub at full feedback */
                float q[MP_COUNT]; memset(q, 0, sizeof q);
                q[MP_DLY_TIME] = 0.6f; q[MP_DLY_FDBK] = c == 2 ? 1.0f : 0.6f; q[MP_DLY_TONE] = 0.5f; q[MP_DLY_SPACE] = 0.5f; q[MP_DLY_MODE] = 1; q[MP_DLY_MIX] = 1; q[MP_DLY_TYPE] = c > 0;
                float tl, tr; moono_delay_times(q, 120, &tl, &tr); const int T = (int)(tl * 44100);
                moono_delay_init(&dl, 44100, 7); memset(xin, 0, sizeof xin);
                for (int k = 0; k < 8000; k++) xin[k] = expf(-k / 2000.0f) * (0.35f * sinf(0.0114f * k) + 0.35f * sinf(0.114f * k));   /* 80 and 800 Hz */
                for (int k = 0; k + 128 <= 220500; k += 128) moono_delay_process(&dl, q, 120, xin + k, NULL, ol + k, orr + k, 128);
                if (c == 2) { for (int k = 8000; k < 220416; k++) pk = fmaxf(pk, fabsf(ol[k])); break; }
                for (int e = 0; e < 2; e++) { float y = 0, z = 0; const int from = (e ? 6 : 1) * T; for (int k = from; k < from + T; k++) { y += 0.025f * (ol[k] - y); z += 0.025f * (y - z); lo[c][e] += z * z; all[c][e] += ol[k] * ol[k]; } }
            }
            CHECK(all[1][1] / all[1][0] >= all[0][1] / all[0][0], "Dub: its repeats last (%.4f, Clean %.4f)", all[1][1] / all[1][0], all[0][1] / all[0][0]);
            CHECK(lo[1][1] / lo[1][0] > lo[0][1] / lo[0][0], "Dub: the note's lows last too (%.4f, Clean %.4f)", lo[1][1] / lo[1][0], lo[0][1] / lo[0][0]);
            CHECK(pk > 0.05f && pk < 1.0f, "Dub, full feedback: rings, bounded (%.2f)", pk);
            {   /* Tone up, in Dub: thinner (user 2026-12-19): the second echo's lows go, its mids stay; full feedback still rings, bounded */
                double b[2][2] = { { 0 } }; float top = 0;
                for (int c = 0; c < 3; c++) {                    /* the centre; full up; full up at full feedback */
                    float q[MP_COUNT]; memset(q, 0, sizeof q);
                    q[MP_DLY_TIME] = 0.6f; q[MP_DLY_FDBK] = c == 2 ? 1.0f : 0.6f; q[MP_DLY_TONE] = c ? 1.0f : 0.5f; q[MP_DLY_SPACE] = 0.5f; q[MP_DLY_MODE] = 1; q[MP_DLY_MIX] = 1; q[MP_DLY_TYPE] = 1;
                    float tl, tr; moono_delay_times(q, 120, &tl, &tr); const int T = (int)(tl * 44100);
                    moono_delay_init(&dl, 44100, 7); memset(xin, 0, sizeof xin);
                    for (int k = 0; k < 8000; k++) xin[k] = expf(-k / 2000.0f) * (0.35f * sinf(0.0114f * k) + 0.35f * sinf(0.114f * k));
                    for (int k = 0; k + 128 <= 220500; k += 128) moono_delay_process(&dl, q, 120, xin + k, NULL, ol + k, orr + k, 128);
                    if (c == 2) { for (int k = 176400; k < 220416; k++) top = fmaxf(top, fabsf(ol[k])); break; }
                    float y = 0, z = 0;
                    for (int k = 2 * T; k < 3 * T; k++) { y += 0.025f * (ol[k] - y); z += 0.025f * (y - z); b[c][0] += z * z; b[c][1] += (ol[k] - y) * (ol[k] - y); }
                }
                CHECK(b[1][0] < 0.05 * b[0][0] && b[1][1] > 0.1 * b[0][1], "Dub, Tone up: thin (lows x%.4f, mids x%.2f)", b[1][0] / b[0][0], b[1][1] / b[0][1]);
                CHECK(top > 0.05f && top < 1.0f, "Dub, Tone up, full feedback: rings, bounded (%.2f)", top);
            }
            {   /* a loud bass note stays a bass note (user 2026-12-19: "too crunchy on bassy material"): 55 Hz, its harmonics (were 0.26) */
                float q[MP_COUNT]; memset(q, 0, sizeof q);
                q[MP_DLY_TIME] = 0.6f; q[MP_DLY_TONE] = 0.5f; q[MP_DLY_SPACE] = 0.5f; q[MP_DLY_MIX] = 1; q[MP_DLY_TYPE] = 1;   /* Blend, wet alone */
                moono_delay_init(&dl, 44100, 7);
                const double w = 2 * 3.14159265358979 * 55 / 44100;
                for (int k = 0; k < 220500; k++) xin[k] = 0.6f * (float)sin(w * k);
                for (int k = 0; k + 128 <= 220500; k += 128) moono_delay_process(&dl, q, 120, xin + k, NULL, ol + k, orr + k, 128);
                double h1 = 0, hs = 0; const int from = 88200, n = 8018;   /* ten cycles, windowed: its harmonics (the wow bends it, so no fit to a steady sine) */
                for (int h = 1; h <= 20; h++) {
                    double c = 0, s = 0;
                    for (int k = 0; k < n; k++) { const double g = (0.5 - 0.5 * cos(2 * 3.14159265358979 * k / n)) * ol[from + k]; c += g * cos(h * w * k); s += g * sin(h * w * k); }
                    if (h == 1) h1 = c * c + s * s; else hs += c * c + s * s;
                }
                const double lvl = 4 * sqrt(h1) / n, bad = sqrt(hs / h1);
                CHECK(lvl > 0.2 && bad < 0.08, "Dub: a loud bass note doesn't break up (%.3f, level %.2f)", bad, lvl);
            }
        }
        /* Space synced: in steps, each ratio over its seventh of the knob */
        {
            const float want[7] = { -1.0f, -0.585f, -0.415f, 0.0f, 0.415f, 0.585f, 1.0f };
            int bad = 0;
            for (int r = 0; r < 7; r++) for (int dd = -6; dd <= 6; dd++) {
                float x = -1.0f + r / 3.0f + dd * 0.025f;
                if (x >= -1.0f && x <= 1.0f && fabsf(moono_delay_space_log2(x) - want[r]) > 0.002f) bad++;
            }
            CHECK(!bad, "Space synced: in steps, the ratios (%d off)", bad);
        }
#endif
        api->set_param(in, "state", saved); render(in, 400, NULL);
    }
    api->destroy_instance(in);
    printf(fails ? "%d FAILED\n" : "all passed\n", fails);
    return fails != 0;
}
