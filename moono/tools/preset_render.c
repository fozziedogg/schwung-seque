/* Render a preset through the plugin, exactly as loading it on the Move plays it: stereo float WAV.
 *
 *   build/preset_render <preset index | "state string"> <phrase> [-o out.wav] [key=value ...]
 *
 * Phrases: bass, lead, stab, pad, pluck, acid. 110 BPM. key=value goes through set_param (panel
 * units, as a knob would), after the preset. */
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "../src/plugin_api_v1.h"

plugin_api_v2_t *move_plugin_init_v2(const host_api_v1_t *host);

#define SR 44100
#define BPM 110.0f
static float host_bpm(void) { return BPM; }
static double host_beat(void) { return -1.0; }
static host_api_v1_t host;

typedef struct { float at, len; int note, vel; } ev_t;

static void put32(FILE *f, unsigned v) { fwrite(&v, 4, 1, f); }
static void put16(FILE *f, unsigned short v) { fwrite(&v, 2, 1, f); }

int main(int argc, char **argv) {
    if (argc < 3) { fprintf(stderr, "usage: preset_render <index|state> <bass|lead|stab|pad|pluck|acid> [-o out.wav] [key=value ...]\n"); return 2; }
    host.get_bpm = host_bpm; host.get_beat_position = host_beat;
    plugin_api_v2_t *api = move_plugin_init_v2(&host);
    void *in = api->create_instance("/tmp", NULL);
    const char *out = "preset.wav";
    if (strchr(argv[1], '=')) api->set_param(in, "state", argv[1]); else api->set_param(in, "preset", argv[1]);
    for (int i = 3; i < argc; i++) {
        if (!strcmp(argv[i], "-o") && i + 1 < argc) { out = argv[++i]; continue; }
        char kv[256]; snprintf(kv, sizeof kv, "%s", argv[i]);
        char *eq = strchr(kv, '='); if (!eq) continue; *eq = 0; api->set_param(in, kv, eq + 1);
    }
    ev_t ev[64]; int ne = 0; float beats = 8;
    const char *ph = argv[2];
    if (!strcmp(ph, "bass")) {          /* a 1/8 riff, two bars */
        const int n[] = { 36, 36, 48, 36, 39, 36, 43, 41, 36, 36, 48, 36, 46, 43, 39, 41 };
        for (int i = 0; i < 16; i++) ev[ne++] = (ev_t){ i * 0.5f, 0.35f, n[i], i % 4 ? 96 : 122 };
    } else if (!strcmp(ph, "lead")) {   /* legato melody, overlapping notes (glide) */
        const int n[] = { 60, 63, 67, 70, 68, 67, 63, 65 };
        const float l[] = { 1, 0.5f, 0.5f, 1.5f, 0.5f, 1, 1, 2 };
        float t = 0; for (int i = 0; i < 8; i++) { ev[ne++] = (ev_t){ t, l[i] + 0.05f, n[i], 105 }; t += l[i]; }
        beats = t + 4;
    } else if (!strcmp(ph, "stab")) {   /* offbeat stabs */
        const int n[] = { 48, 48, 51, 46 };
        for (int i = 0; i < 4; i++) ev[ne++] = (ev_t){ 1.0f * i + 0.5f + (i > 1 ? 2.0f : 0.0f), 0.2f, n[i], 115 };
        beats = 12;
    } else if (!strcmp(ph, "pad")) {    /* long notes */
        const int n[] = { 55, 58, 53, 51 };
        for (int i = 0; i < 4; i++) ev[ne++] = (ev_t){ 3.0f * i, 2.8f, n[i], 90 };
        beats = 16;
    } else if (!strcmp(ph, "pluck")) {  /* as delay_render longpluck */
        const int n[] = { 48, 55, 63, 60, 58, 55 };
        for (int i = 0; i < 6; i++) ev[ne++] = (ev_t){ i * 1.0f + (i > 2 ? 1.0f : 0.0f), 0.5f, n[i], i % 2 ? 95 : 120 };
        beats = 14;
    } else if (!strcmp(ph, "acid")) {   /* 1/16 line, slides on the tied notes, accents */
        const int n[] = { 36, 36, 48, 36, 39, 51, 36, 43, 36, 46, 36, 48, 41, 36, 39, 43 };
        for (int k = 0; k < 2; k++) for (int i = 0; i < 16; i++) {
            int slide = (i % 5) == 4;
            ev[ne++] = (ev_t){ k * 4 + i * 0.25f, slide ? 0.3f : 0.15f, n[i], (i % 4 == 0 || i == 5) ? 127 : 88 };
        }
        beats = 12;
    } else { fprintf(stderr, "unknown phrase %s\n", ph); return 2; }
    const float spb = 60.0f / BPM;
    const int frames = (int)(beats * spb * SR);
    float *buf = calloc((size_t)frames * 2, sizeof(float));
    int16_t blk[256];
    /* note on/off at block edges (2.9 ms) */
    for (int f = 0; f < frames; f += 128) {
        for (int i = 0; i < ne; i++) {
            int off = (int)((ev[i].at + ev[i].len) * spb * SR);
            if (off >= f && off < f + 128) { unsigned char m[3] = { 0x80, (unsigned char)ev[i].note, 0 }; api->on_midi(in, m, 3, 0); }
        }
        for (int i = 0; i < ne; i++) {
            int on = (int)(ev[i].at * spb * SR);
            if (on >= f && on < f + 128) { unsigned char m[3] = { 0x90, (unsigned char)ev[i].note, (unsigned char)ev[i].vel }; api->on_midi(in, m, 3, 0); }
        }
        api->render_block(in, blk, 128);
        for (int k = 0; k < 128 && f + k < frames; k++) { buf[2 * (f + k)] = blk[2 * k] / 32768.0f; buf[2 * (f + k) + 1] = blk[2 * k + 1] / 32768.0f; }
    }
    float peak = 0; for (int i = 0; i < frames * 2; i++) if (fabsf(buf[i]) > peak) peak = fabsf(buf[i]);
    FILE *fo = fopen(out, "wb"); if (!fo) { perror(out); return 1; }
    unsigned data = (unsigned)frames * 8;
    fwrite("RIFF", 1, 4, fo); put32(fo, 36 + data); fwrite("WAVEfmt ", 1, 8, fo); put32(fo, 16); put16(fo, 3); put16(fo, 2);
    put32(fo, SR); put32(fo, SR * 8); put16(fo, 8); put16(fo, 32); fwrite("data", 1, 4, fo); put32(fo, data);
    fwrite(buf, sizeof(float), (size_t)frames * 2, fo); fclose(fo);
    printf("%s: %.1f s, peak %.2f (%.1f dBFS)\n", out, frames / (float)SR, peak, 20 * log10f(peak + 1e-9f));
    api->destroy_instance(in);
    return 0;
}
