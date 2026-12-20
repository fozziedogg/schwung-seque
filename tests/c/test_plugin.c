/*
 * The whole DSP plugin, through its real entry points (set_param, on_midi,
 * render_block), as Schwung drives it. Build: scripts/test.sh
 *
 *  1. Every command batch the UI sent during tests/ui_smoke.test.mjs
 *     (build/ui_cmds.txt) is applied: none may be dropped (status unk=0, bad=0).
 *  2. Arp end to end: the UI's arp command, pads pressed, the transport
 *     stopped: notes come one at a time at the arp speed, not as a chord.
 */
#include <math.h>
#ifndef M_PI
#define M_PI 3.14159265358979323846   /* glibc hides it under -std=c11 */
#endif
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "plugin_api_v1.h"
#include "recev.h"

plugin_api_v2_t *move_plugin_init_v2(const host_api_v1_t *host);

static int failures = 0;
#define CHECK(c) do { if (!(c)) { failures++; fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #c); } } while (0)

static int blk = 0, ons = 0, on_blk[64], on_note[64], on_vel[64];
static int ext(const uint8_t *m, int len) {
    for (int i = 0; i + 3 < len + 1 && i < len; i += 4)
        if ((m[i + 1] & 0xF0) == 0x90 && m[i + 3] && ons < 64) { on_blk[ons] = blk; on_note[ons] = m[i + 2]; on_vel[ons] = m[i + 3]; ons++; }
    return len;
}
static float host_bpm_now = 120.0f;
static float bpm(void) { return host_bpm_now; }

static plugin_api_v2_t *api;
static void *fresh(void) {
    static host_api_v1_t h;
    memset(&h, 0, sizeof h);
    h.sample_rate = 44100; h.frames_per_block = 128; h.midi_send_external = ext; h.get_bpm = bpm;
    api = move_plugin_init_v2(&h);
    return api->create_instance("", "");
}
static long stat_of(void *s, const char *key) {
    char st[1024], k[32];
    api->get_param(s, "status", st, sizeof st);
    snprintf(k, sizeof k, "%s=", key);
    for (char *p = st; (p = strstr(p, k)); p++) if (p == st || p[-1] == ',') return atol(p + strlen(k));
    return -1;
}

static void test_ui_commands(const char *path) {
    FILE *f = fopen(path, "r");
    if (!f) { fprintf(stderr, "plugin: %s missing (run the node tests first)\n", path); failures++; return; }
    void *s = fresh();
    static char line[4096], batch[4200];
    int seq = 0, batches = 0;
    while (fgets(line, sizeof line, f)) {
        line[strcspn(line, "\n")] = 0;
        char *bar = strchr(line, '|');
        if (!bar) continue;
        snprintf(batch, sizeof batch, "%d|%s", ++seq, bar + 1);   /* renumber: the DSP takes them in order */
        api->set_param(s, "cmd", batch);
        batches++;
    }
    fclose(f);
    CHECK(batches > 50);
    CHECK(stat_of(s, "ack") == seq);
    long unk = stat_of(s, "unk"), bad = stat_of(s, "bad");
    if (unk || bad) fprintf(stderr, "plugin: %ld unknown / wrong-count commands, %ld bad batches\n", unk, bad);
    CHECK(unk == 0 && bad == 0);
    api->destroy_instance(s);
}

static void test_arp_end_to_end(void) {
    void *s = fresh();
    int16_t buf[256];
    api->set_param(s, "cmd", "1|ping 1;pads 0 0;src 0;bpm 1200;scl 0 2741");
    api->set_param(s, "cmd", "2|pmap 0 48 50 52 53 55 57 59 60");
    api->set_param(s, "cmd", "3|arp 0 1 0 6 1 0 4 50");          /* exactly what ui.js sendArp sends */
    CHECK(stat_of(s, "unk") == 0);
    for (blk = 0; blk < 5; blk++) api->render_block(s, buf, 128);
    ons = 0;
    const uint8_t pads[3][3] = { { 0x90, 68, 100 }, { 0x90, 70, 100 }, { 0x90, 72, 100 } };
    for (int k = 0; k < 3; k++) api->on_midi(s, pads[k], 3, MOVE_MIDI_SOURCE_INTERNAL);
    for (; blk < 200; blk++) api->render_block(s, buf, 128);
    /* 1/16 at 120 BPM = 125 ms = ~43 blocks: C E G C E, one at a time */
    CHECK(ons >= 4 && ons <= 5);
    CHECK(on_note[0] == 48 && on_note[1] == 52 && on_note[2] == 55 && on_note[3] == 48);
    CHECK(on_blk[1] - on_blk[0] >= 40 && on_blk[1] - on_blk[0] <= 46);
    /* released, not latched: it stops */
    const uint8_t offs[3][3] = { { 0x80, 68, 0 }, { 0x80, 70, 0 }, { 0x80, 72, 0 } };
    for (int k = 0; k < 3; k++) api->on_midi(s, offs[k], 3, MOVE_MIDI_SOURCE_INTERNAL);
    for (; blk < 260; blk++) api->render_block(s, buf, 128);
    int n = ons;
    for (; blk < 400; blk++) api->render_block(s, buf, 128);
    CHECK(ons == n);
    CHECK(stat_of(s, "open") == 0);
    /* latched via the UI's command: keeps going after release */
    api->set_param(s, "cmd", "4|latch 0 1");
    api->on_midi(s, pads[0], 3, MOVE_MIDI_SOURCE_INTERNAL);
    api->on_midi(s, offs[0], 3, MOVE_MIDI_SOURCE_INTERNAL);
    n = ons;
    for (; blk < 600; blk++) api->render_block(s, buf, 128);
    CHECK(ons > n + 2);
    api->destroy_instance(s);
}

/* Euclid, running: pads don't sound (they set the voice's note, heard on
 * the next hit); stopped, they preview. */
static void test_euclid_pads_silent_while_running(void) {
    void *s = fresh();
    int16_t buf[256];
    api->set_param(s, "cmd", "1|ping 1;pads 0 0;src 1;bpm 1200;pmap 0 61 62 63 64 65 66 67 68");
    api->set_param(s, "cmd", "2|euc 0 1 0;ev 0 0 0 16 0 100 2 6 0 0 0 0 48");   /* on, no hits */
    for (blk = 0; blk < 5; blk++) api->render_block(s, buf, 128);
    const uint8_t on0[3] = { 0x90, 68, 100 }, off0[3] = { 0x80, 68, 0 };
    ons = 0;
    api->on_midi(s, on0, 3, MOVE_MIDI_SOURCE_INTERNAL);
    for (; blk < 10; blk++) api->render_block(s, buf, 128);
    CHECK(ons == 1 && on_note[0] == 61);                 /* stopped: previewed */
    api->on_midi(s, off0, 3, MOVE_MIDI_SOURCE_INTERNAL);
    api->set_param(s, "cmd", "3|play 1");
    for (; blk < 20; blk++) api->render_block(s, buf, 128);
    ons = 0;
    api->on_midi(s, on0, 3, MOVE_MIDI_SOURCE_INTERNAL);
    for (; blk < 30; blk++) api->render_block(s, buf, 128);
    CHECK(ons == 0);                                     /* running: silent */
    api->on_midi(s, off0, 3, MOVE_MIDI_SOURCE_INTERNAL);
    CHECK(stat_of(s, "open") == 0);
    api->destroy_instance(s);
}

/* Arp, Shift held: a pad plays nothing (the UI adds it to the arp with atog). */
static void test_arp_shift_pad_silent(void) {
    void *s = fresh();
    int16_t buf[256];
    api->set_param(s, "cmd", "1|ping 1;pads 0 0;src 0;bpm 1200;scl 0 2741");
    api->set_param(s, "cmd", "2|pmap 0 48 50 52 53 55 57 59 60");
    api->set_param(s, "cmd", "3|arp 0 1 0 6 1 0 4 50");
    for (blk = 0; blk < 5; blk++) api->render_block(s, buf, 128);
    const uint8_t shon[3] = { 0xB0, 49, 127 }, shoff[3] = { 0xB0, 49, 0 }, p0[3] = { 0x90, 68, 100 }, p0off[3] = { 0x80, 68, 0 };
    ons = 0;
    api->on_midi(s, shon, 3, MOVE_MIDI_SOURCE_INTERNAL);
    api->on_midi(s, p0, 3, MOVE_MIDI_SOURCE_INTERNAL);
    for (; blk < 60; blk++) api->render_block(s, buf, 128);
    CHECK(ons == 0);                                     /* nothing sounded, no arp */
    api->on_midi(s, p0off, 3, MOVE_MIDI_SOURCE_INTERNAL);
    api->on_midi(s, shoff, 3, MOVE_MIDI_SOURCE_INTERNAL);
    api->set_param(s, "cmd", "4|atog 0 52 100");          /* unlatched: only edits the (stopped) notes */
    for (; blk < 80; blk++) api->render_block(s, buf, 128);
    CHECK(ons == 0);
    api->set_param(s, "cmd", "5|latch 0 1");              /* latch: they play */
    for (; blk < 200; blk++) api->render_block(s, buf, 128);
    CHECK(ons >= 2 && on_note[0] == 52);
    /* latch: off stops (notes kept), on plays them again */
    api->set_param(s, "cmd", "6|latch 0 0");
    for (; blk < 220; blk++) api->render_block(s, buf, 128);
    int n = ons;
    for (; blk < 320; blk++) api->render_block(s, buf, 128);
    CHECK(ons == n);                                     /* stopped */
    api->set_param(s, "cmd", "7|latch 0 1");
    for (; blk < 420; blk++) api->render_block(s, buf, 128);
    CHECK(ons > n && on_note[ons - 1] == 52);            /* playing its notes again */
    api->destroy_instance(s);
}

/* Arp: a note added (Shift + pad) mid-round joins at the next round; the
 * round in progress plays out as it was. */
static void test_arp_add_next_round(void) {
    void *s = fresh();
    int16_t buf[256];
    api->set_param(s, "cmd", "1|ping 1;pads 0 0;src 0;bpm 1200;scl 0 2741");
    api->set_param(s, "cmd", "2|pmap 0 48 50 52 53 55 57 59 60");
    api->set_param(s, "cmd", "3|arp 0 1 0 6 1 0 4 50;latch 0 1");
    for (blk = 0; blk < 5; blk++) api->render_block(s, buf, 128);
    const uint8_t on0[3] = { 0x90, 68, 100 }, on1[3] = { 0x90, 69, 100 }, off0[3] = { 0x80, 68, 0 }, off1[3] = { 0x80, 69, 0 };
    ons = 0;
    api->on_midi(s, on0, 3, MOVE_MIDI_SOURCE_INTERNAL); api->on_midi(s, on1, 3, MOVE_MIDI_SOURCE_INTERNAL);
    api->on_midi(s, off0, 3, MOVE_MIDI_SOURCE_INTERNAL); api->on_midi(s, off1, 3, MOVE_MIDI_SOURCE_INTERNAL);   /* latched: C D */
    for (; blk < 25; blk++) api->render_block(s, buf, 128);   /* the first note (C) has played */
    CHECK(ons == 1 && on_note[0] == 48);
    api->set_param(s, "cmd", "4|atog 0 52 100");          /* add E mid-round */
    for (; blk < 25 + 43 * 5; blk++) api->render_block(s, buf, 128);
    const int want[5] = { 48, 50, 48, 50, 52 };            /* C D, then the new round C D E */
    CHECK(ons >= 5);
    for (int k = 0; k < 5 && k < ons; k++) CHECK(on_note[k] == want[k]);
    api->destroy_instance(s);
}

static void test_click_audio(void) {
    /* cin 1 at 120 BPM (INTERNAL): clicks in the audio at 0, .5, 1, 1.5 s;
     * silence between; then the metronome only if it's on. */
    void *s = fresh();
    static int16_t buf[256];
    api->set_param(s, "cmd", "1|src 1;bpm 1200;met 0 60;cin 1");
    long loud_at[64]; int nl = 0; long t = 0; int was = 0;
    for (int b = 0; b < 44100 * 3 / 128; b++, t += 128) {
        api->render_block(s, buf, 128);
        int peak = 0;
        for (int n = 0; n < 256; n++) { int v = buf[n] < 0 ? -buf[n] : buf[n]; if (v > peak) peak = v; }
        int loud = peak > 2000;
        if (loud && !was && nl < 64) loud_at[nl++] = t;
        was = loud;
    }
    CHECK(nl == 4);                                       /* count-in only: the metronome is off */
    for (int k = 0; k < nl && k < 4; k++) CHECK(labs(loud_at[k] - k * 22050) <= 128);
    CHECK(stat_of(s, "play") == 1 && stat_of(s, "cin") == 0);
    api->set_param(s, "cmd", "2|met 1 60");
    nl = 0; was = 0;
    for (int b = 0; b < 44100 * 2 / 128; b++) {
        api->render_block(s, buf, 128);
        int peak = 0;
        for (int n = 0; n < 256; n++) { int v = buf[n] < 0 ? -buf[n] : buf[n]; if (v > peak) peak = v; }
        if (peak > 2000 && !was) nl++;
        was = peak > 2000;
    }
    CHECK(nl == 4);                                       /* the metronome: 4 beats in 2 s */
    api->set_param(s, "cmd", "3|met 1 0");
    api->render_block(s, buf, 128);
    for (int b = 0; b < 400; b++) { api->render_block(s, buf, 128); for (int n = 0; n < 256; n++) CHECK(buf[n] == 0); }
    api->destroy_instance(s);
}

static long rec_field(void *s, const char *key) {
    char st[2048], k[32];
    api->get_param(s, "rec", st, sizeof st);
    snprintf(k, sizeof k, "%s=", key);
    for (char *p = st; (p = strstr(p, k)); p++) if (p == st || p[-1] == ',') return atol(p + strlen(k));
    return -1;
}

static void test_recording(void) {
    /* Internal, 120 BPM, 1/16 steps (5512.5 samples each). Pads 0..7 = C3.. */
    void *s = fresh();
    static int16_t buf[256];
    api->set_param(s, "cmd", "1|src 1;bpm 1200;pads 0 0;pmap 0 48 50 52 53 55 57 59 60;rec 1;play 1");
    long t = 0;
    #define RUN_TO(samples) do { const long to_ = (samples); while (t + 128 <= to_) { api->render_block(s, buf, 128); t += 128; } } while (0)
    const uint8_t on0[3] = { 0x90, 68, 90 }, off0[3] = { 0x80, 68, 0 };
    const uint8_t on1[3] = { 0x90, 69, 80 }, off1[3] = { 0x80, 69, 0 };
    const uint8_t on2[3] = { 0x90, 70, 70 }, off2[3] = { 0x80, 70, 0 };
    /* on step 5 (0.5 s), held an 1/8 (0.25 s): step 4, nudge 0, length 4/32 */
    RUN_TO(22050);
    api->on_midi(s, on0, 3, MOVE_MIDI_SOURCE_INTERNAL);
    CHECK(stat_of(s, "rn") == 0);                         /* not until it's let go */
    RUN_TO(22050 + 11025);
    api->on_midi(s, off0, 3, MOVE_MIDI_SOURCE_INTERNAL);
    CHECK(stat_of(s, "rn") == 1);
    long a = rec_field(s, "a0"), b = rec_field(s, "b0");
    CHECK((a >> 24) == 0 && ((a >> 16) & 255) == 4 && ((a >> 8) & 255) == 12 && (a & 255) == 4);
    CHECK((b >> 8 & 127) == 48 && (b & 127) == 90);
    /* 20 ms early for step 9 (1 s): step 8, nudge -4 (20/125 x 24 = 3.8) */
    RUN_TO(44100 - 882);
    api->on_midi(s, on1, 3, MOVE_MIDI_SOURCE_INTERNAL);
    /* and another pad 5 ms later: the same step, a chord */
    RUN_TO(44100 - 882 + 256);
    api->on_midi(s, on2, 3, MOVE_MIDI_SOURCE_INTERNAL);
    RUN_TO(44100 + 2000);
    api->on_midi(s, off1, 3, MOVE_MIDI_SOURCE_INTERNAL);
    api->on_midi(s, off2, 3, MOVE_MIDI_SOURCE_INTERNAL);
    CHECK(stat_of(s, "rn") == 3);
    long a1 = rec_field(s, "a1"), a2 = rec_field(s, "a2");
    CHECK(((a1 >> 16) & 255) == 8 && (int)((a1 >> 8) & 255) - 12 == -4);
    CHECK(((a2 >> 16) & 255) == 8 && (int)((a2 >> 8) & 255) - 12 == -4);
    CHECK((rec_field(s, "b1") >> 8 & 127) == 50 && (rec_field(s, "b2") >> 8 & 127) == 52);
    CHECK(!(rec_field(s, "b1") & 0x80) && (rec_field(s, "b2") & 0x80));   /* the 2nd joins the 1st's chord */
    /* (the chord ids: b bits 16-23) the 50/52 chord shares one, step 5's differs */
    CHECK((rec_field(s, "b1") >> 16) == (rec_field(s, "b2") >> 16) && (rec_field(s, "b0") >> 16) != (rec_field(s, "b1") >> 16));
    /* a chord played loosely, 80 ms between notes: still one chord (joins);
     * two notes a 1/16 apart: two steps */
    const uint8_t on3[3] = { 0x90, 71, 90 }, off3[3] = { 0x80, 71, 0 };
    RUN_TO(44100 + 22050);                                /* step 13 */
    api->on_midi(s, on0, 3, MOVE_MIDI_SOURCE_INTERNAL);
    RUN_TO(44100 + 22050 + 3528);                         /* +80 ms */
    api->on_midi(s, on3, 3, MOVE_MIDI_SOURCE_INTERNAL);
    RUN_TO(44100 + 22050 + 8000);
    api->on_midi(s, off3, 3, MOVE_MIDI_SOURCE_INTERNAL); api->on_midi(s, off0, 3, MOVE_MIDI_SOURCE_INTERNAL);   /* released in reverse */
    CHECK(stat_of(s, "rn") == 5);
    CHECK(((rec_field(s, "a3") >> 16) & 255) == 12 && ((rec_field(s, "a4") >> 16) & 255) == 12);
    CHECK((rec_field(s, "b3") & 0x80) && !(rec_field(s, "b4") & 0x80));   /* the joining note's event came first */
    CHECK((rec_field(s, "b3") >> 16) == (rec_field(s, "b4") >> 16));
    RUN_TO(44100 + 33075);                                /* step 15, then step 16 a 1/16 later */
    api->on_midi(s, on0, 3, MOVE_MIDI_SOURCE_INTERNAL); api->on_midi(s, off0, 3, MOVE_MIDI_SOURCE_INTERNAL);
    RUN_TO(44100 + 33075 + 5512);
    api->on_midi(s, on3, 3, MOVE_MIDI_SOURCE_INTERNAL); api->on_midi(s, off3, 3, MOVE_MIDI_SOURCE_INTERNAL);
    CHECK(stat_of(s, "rn") == 7);
    CHECK(((rec_field(s, "a5") >> 16) & 255) == 14 && ((rec_field(s, "a6") >> 16) & 255) == 15);
    CHECK(!(rec_field(s, "b6") & 0x80));
    /* the loop wraps: 1.9 s past the start of bar 2 = step 15 of the loop (index 14... at 2 s + 1.75 s) */
    RUN_TO(88200 + 77175);                                /* bar 2, step 15 */
    api->on_midi(s, on0, 3, MOVE_MIDI_SOURCE_INTERNAL);
    api->set_param(s, "cmd", "2|play 0");                 /* stopped while held: length up to the stop */
    RUN_TO(88200 + 77175 + 5512);
    api->on_midi(s, off0, 3, MOVE_MIDI_SOURCE_INTERNAL);
    CHECK(stat_of(s, "rn") == 8);
    long a3 = rec_field(s, "a7");
    CHECK(((a3 >> 16) & 255) == 14 && (a3 & 255) >= 1 && (a3 & 255) <= 2);
    /* not recording: nothing */
    api->set_param(s, "cmd", "3|rec 0;play 1");
    RUN_TO(t + 20000);
    api->on_midi(s, on0, 3, MOVE_MIDI_SOURCE_INTERNAL);
    RUN_TO(t + 5000);
    api->on_midi(s, off0, 3, MOVE_MIDI_SOURCE_INTERNAL);
    CHECK(stat_of(s, "rn") == 8);
    api->destroy_instance(s);
}

static void test_follow_record(void) {
    /* Following Move: Move at 120 but get_bpm stuck at 165. Record arms the
     * count-in; Move starts; its first bar counts in (clicks on its own
     * pulses); a note on seque's beat 2 lands on step 5, one just before the
     * downbeat lands on step 1, early. */
    host_bpm_now = 165.0f;
    void *s = fresh();
    static int16_t buf[256];
    api->set_param(s, "cmd", "1|src 0;pads 0 0;pmap 0 48 50 52 53 55 57 59 60;rec 1;cin 1");
    const double ppulse = 44100.0 * 60.0 / (120.0 * 24);
    const uint8_t fa = 0xFA, f8 = 0xF8;
    const uint8_t on0[3] = { 0x90, 68, 90 }, off0[3] = { 0x80, 68, 0 };
    const uint8_t on1[3] = { 0x90, 69, 90 }, off1[3] = { 0x80, 69, 0 };
    api->on_midi(s, &fa, 1, MOVE_MIDI_SOURCE_INTERNAL);
    long t = 0; double next = 0; int pulses = 0;
    /* run Move's clock to pulse n (pulses sent so far), rendering blocks between */
    #define MOVE_TO(n) do { while (pulses < (n)) { while (next < t + 128 && pulses < (n)) { api->on_midi(s, &f8, 1, MOVE_MIDI_SOURCE_INTERNAL); pulses++; next += ppulse; } if (pulses < (n) || next >= t + 128) { api->render_block(s, buf, 128); t += 128; } } } while (0)
    MOVE_TO(48);
    CHECK(stat_of(s, "cin") > 0);                         /* still counting in */
    /* the first pulse after Start is the count-in's first click: seque's downbeat is pulse 97 */
    MOVE_TO(96);
    api->on_midi(s, on1, 3, MOVE_MIDI_SOURCE_INTERNAL);   /* a pulse before the downbeat */
    MOVE_TO(98);
    api->on_midi(s, off1, 3, MOVE_MIDI_SOURCE_INTERNAL);
    MOVE_TO(97 + 24);                                     /* seque's beat 2 = step 5 */
    api->on_midi(s, on0, 3, MOVE_MIDI_SOURCE_INTERNAL);
    MOVE_TO(97 + 36);
    api->on_midi(s, off0, 3, MOVE_MIDI_SOURCE_INTERNAL);
    CHECK(stat_of(s, "rn") == 2);
    long a0 = rec_field(s, "a0"), a1 = rec_field(s, "a1");
    CHECK(((a0 >> 16) & 255) == 0 && (int)((a0 >> 8) & 255) - 12 < 0);        /* step 1, early */
    if (!(((a1 >> 16) & 255) == 4 && abs((int)((a1 >> 8) & 255) - 12) <= 1)) fprintf(stderr, "a1 step %ld nudge %ld len %ld\n", (a1 >> 16) & 255, ((a1 >> 8) & 255) - 12, a1 & 255);
    CHECK(((a1 >> 16) & 255) == 4 && abs((int)((a1 >> 8) & 255) - 12) <= 1);  /* step 5, on time */
    CHECK((a1 & 255) == 4);                               /* held 12 pulses = 4/32 */
    CHECK(stat_of(s, "cin") == 0);
    /* a note late in the bar (step 9), then Stop; a second take: its first
     * note on the downbeat must land on step 1, not with the last take's */
    MOVE_TO(97 + 48);
    api->on_midi(s, on0, 3, MOVE_MIDI_SOURCE_INTERNAL);
    MOVE_TO(97 + 50);
    api->on_midi(s, off0, 3, MOVE_MIDI_SOURCE_INTERNAL);
    CHECK(stat_of(s, "rn") == 3 && ((rec_field(s, "a2") >> 16) & 255) == 8);
    const uint8_t fc = 0xFC;
    api->on_midi(s, &fc, 1, MOVE_MIDI_SOURCE_INTERNAL);
    for (int b = 0; b < 50; b++) { api->render_block(s, buf, 128); t += 128; }
    api->set_param(s, "cmd", "2|rec 0");
    api->set_param(s, "cmd", "3|rec 1;cin 1");
    api->on_midi(s, &fa, 1, MOVE_MIDI_SOURCE_INTERNAL);
    pulses = 0; next = (double)t;
    MOVE_TO(97);                                          /* the downbeat after the count-in */
    api->on_midi(s, on1, 3, MOVE_MIDI_SOURCE_INTERNAL);
    MOVE_TO(99);
    api->on_midi(s, off1, 3, MOVE_MIDI_SOURCE_INTERNAL);
    CHECK(stat_of(s, "rn") == 4);
    long a3 = rec_field(s, "a3");
    if (((a3 >> 16) & 255) != 0) fprintf(stderr, "take 2: step %ld\n", (a3 >> 16) & 255);
    CHECK(((a3 >> 16) & 255) == 0);
    api->destroy_instance(s);
    host_bpm_now = 120.0f;
}

static void test_capture(void) {
    /* Internal 120 BPM, 1/16 steps = 6 pulses = 5512.5 samples; one pulse = 918.75. */
    void *s = fresh();
    static int16_t buf[256];
    long t = 0;
    const double P = 918.75;
    api->set_param(s, "cmd", "1|src 1;bpm 1200;pads 0 0;pmap 0 48 50 52 53 55 57 59 60;play 1");
    #define RUNP(pulses) do { const long to_ = (long)((pulses) * P); while (t + 128 <= to_) { api->render_block(s, buf, 128); t += 128; } } while (0)
    uint8_t on[3] = { 0x90, 68, 90 }, off[3] = { 0x80, 68, 0 };
    #define TAP(pad, at, len) do { RUNP(at); on[1] = off[1] = (uint8_t)(68 + (pad)); api->on_midi(s, on, 3, MOVE_MIDI_SOURCE_INTERNAL); RUNP((at) + (len)); api->on_midi(s, off, 3, MOVE_MIDI_SOURCE_INTERNAL); } while (0)
    /* not recording: a phrase over two bars of a one-bar loop (steps 3, 7,
     * then 20), then two bars of silence before Capture: the whole phrase
     * comes in, laid out over two pages (the loop grows) */
    TAP(0, 12, 3);
    TAP(1, 36, 3);
    TAP(2, 96 + 18, 6);
    RUNP(96 + 18 + 6 + 2 * 96);
    CHECK(stat_of(s, "rn") == 0);                         /* nothing recorded */
    api->set_param(s, "cmd", "2|cap");
    for (int b = 0; b < 4; b++) { api->render_block(s, buf, 128); t += 128; }
    CHECK(stat_of(s, "cps") == 1 && stat_of(s, "cpn") == 3);
    CHECK(stat_of(s, "rn") == 3);
    long a0 = rec_field(s, "a0"), a1x = rec_field(s, "a1"), a2x = rec_field(s, "a2"), b2x = rec_field(s, "b2");
    CHECK(((a0 >> 16) & 255) == 2 && ((a1x >> 16) & 255) == 6 && ((a2x >> 16) & 255) == 19);
    CHECK((a2x & 255) == 2 && (b2x >> 8 & 127) == 52 && (b2x & 0x8000));   /* grow: the loop takes 2 pages */
    /* a short phrase later in the same run fits the loop: where it was played */
    const double now0 = (double)t / P;
    const int bar = (int)(now0 / 96) + 1;
    TAP(3, bar * 96 + 30, 3);                             /* step 6 of its bar */
    RUNP(bar * 96 + 40);
    api->set_param(s, "cmd", "3|rack 3;cap");
    for (int b = 0; b < 4; b++) { api->render_block(s, buf, 128); t += 128; }
    CHECK(stat_of(s, "cpn") == 1);
    long a3x = rec_field(s, "a3"), b3x = rec_field(s, "b3");
    CHECK(((a3x >> 16) & 255) == 5 && !(b3x & 0x8000));
    api->set_param(s, "cmd", "4|rack 4;play 0");
    /* stopped: noodling, two bars' silence, then the phrase: on 0, 1/8 later, held a 1/4 */
    long base = t;
    #define RUNS(pulses) do { const long to_ = base + (long)((pulses) * P); while (t + 128 <= to_) { api->render_block(s, buf, 128); t += 128; } } while (0)
    RUNS(10); on[1] = 75; api->on_midi(s, on, 3, MOVE_MIDI_SOURCE_INTERNAL); RUNS(14); off[1] = 75; api->on_midi(s, off, 3, MOVE_MIDI_SOURCE_INTERNAL);
    RUNS(14 + 200);
    on[1] = 68; api->on_midi(s, on, 3, MOVE_MIDI_SOURCE_INTERNAL); RUNS(214 + 3); off[1] = 68; api->on_midi(s, off, 3, MOVE_MIDI_SOURCE_INTERNAL);
    RUNS(214 + 12); on[1] = 69; api->on_midi(s, on, 3, MOVE_MIDI_SOURCE_INTERNAL); RUNS(214 + 36); off[1] = 69; api->on_midi(s, off, 3, MOVE_MIDI_SOURCE_INTERNAL);
    RUNS(214 + 60);
    api->set_param(s, "cmd", "5|cap");
    for (int b = 0; b < 4; b++) { api->render_block(s, buf, 128); t += 128; }
    CHECK(stat_of(s, "cpn") == 2);
    long a1 = rec_field(s, "a4"), a2 = rec_field(s, "a5"), b1 = rec_field(s, "b4");
    CHECK(((a1 >> 16) & 255) == 0 && (b1 >> 8 & 127) == 48 && (b1 & 0x8000));   /* the phrase's first note = step 1 */
    CHECK(((a2 >> 16) & 255) == 2 && (a2 & 255) == 8);    /* an 1/8 later = step 3, held a 1/4 = 8/32 */
    api->set_param(s, "cmd", "6|rack 6");
    /* a big capture: 40 notes in a pass come through 16 at a time as the UI reads */
    api->set_param(s, "cmd", "7|play 1");
    for (int k = 0; k < 40; k++) TAP(k % 8, 2 + k * 2, 1);
    RUNP(2 + 40 * 2 + 1);
    api->set_param(s, "cmd", "8|cap");
    for (int b = 0; b < 4; b++) { api->render_block(s, buf, 128); t += 128; }
    CHECK(stat_of(s, "rn") == 6 + 16);                    /* only what the ring holds */
    api->set_param(s, "cmd", "9|rack 22");
    for (int b = 0; b < 4; b++) { api->render_block(s, buf, 128); t += 128; }
    CHECK(stat_of(s, "rn") == 6 + 32);
    api->set_param(s, "cmd", "10|rack 38");
    for (int b = 0; b < 4; b++) { api->render_block(s, buf, 128); t += 128; }
    CHECK(stat_of(s, "rn") == 6 + stat_of(s, "cpn") && stat_of(s, "cpn") == 40);
    api->destroy_instance(s);
}

static void test_recev_layout(void) {
    /* the same vector as tests/recev.test.mjs: both sides agree on the layout */
    CHECK(recev_a(9, 20, -4, 8) == 152307720u);
    CHECK(recev_b(37, 1, 64, 1, 100) == 2474212u);
}

/* Chords' HOLD: a chord let go keeps sounding until the next chord pad (or
 * HOLD off); RHYTHM: a roll pad repeats its whole chord on the grid. */
static void test_chord_hold_and_rhythm(void) {
    void *s = fresh();
    static int16_t buf[256];
    api->set_param(s, "cmd", "1|src 1;bpm 1200;pads 0 0;pchd 0 48 52 55;pchd 1 50 53 57;pchd 24;phold 1");
    const uint8_t on0[3] = { 0x90, 68, 100 }, off0[3] = { 0x80, 68, 0 }, on1[3] = { 0x90, 69, 100 }, off1[3] = { 0x80, 69, 0 };
    const uint8_t onc[3] = { 0x90, 68 + 24, 100 }, offc[3] = { 0x80, 68 + 24, 0 };
    for (blk = 0; blk < 3; blk++) api->render_block(s, buf, 128);
    api->on_midi(s, on0, 3, MOVE_MIDI_SOURCE_INTERNAL);
    api->on_midi(s, off0, 3, MOVE_MIDI_SOURCE_INTERNAL);
    for (; blk < 6; blk++) api->render_block(s, buf, 128);
    CHECK(stat_of(s, "open") == 3);                      /* let go: still sounding */
    api->on_midi(s, onc, 3, MOVE_MIDI_SOURCE_INTERNAL);  /* a silent pad (a colour button) doesn't end it */
    api->on_midi(s, offc, 3, MOVE_MIDI_SOURCE_INTERNAL);
    for (; blk < 9; blk++) api->render_block(s, buf, 128);
    CHECK(stat_of(s, "open") == 3);
    ons = 0;
    api->on_midi(s, on1, 3, MOVE_MIDI_SOURCE_INTERNAL);  /* the next chord takes over */
    api->on_midi(s, off1, 3, MOVE_MIDI_SOURCE_INTERNAL);
    for (; blk < 12; blk++) api->render_block(s, buf, 128);
    CHECK(ons == 3 && on_note[0] == 50);
    CHECK(stat_of(s, "open") == 3);
    api->set_param(s, "cmd", "2|phold 0");               /* HOLD off: it stops */
    for (; blk < 15; blk++) api->render_block(s, buf, 128);
    CHECK(stat_of(s, "open") == 0);
    /* RHYTHM: pad 0 rolls its chord every 1/32 while held */
    api->set_param(s, "cmd", "3|prol 0 3;play 1");
    long t = 0;
    RUN_TO(44100 - 100);
    ons = 0;
    api->on_midi(s, on0, 3, MOVE_MIDI_SOURCE_INTERNAL);
    RUN_TO(44100 + 11025 - 300);                          /* a beat at 120: 8 hits of 1/32 */
    api->on_midi(s, off0, 3, MOVE_MIDI_SOURCE_INTERNAL);
    RUN_TO(44100 + 22050);
    int c[3] = { 0, 0, 0 };
    for (int i = 0; i < ons; i++) { if (on_note[i] == 48) c[0]++; if (on_note[i] == 52) c[1]++; if (on_note[i] == 55) c[2]++; }
    CHECK(c[0] == 4 && c[1] == 4 && c[2] == 4);
    api->destroy_instance(s);
}

/* Drum's right pads: a velocity pad plays (and records) at its level; a
 * roll pad, held while playing, rolls its drum on the grid, and recording
 * writes each hit with one shared id (the UI stacks them as ratchets). */
static void test_drum_pads(void) {
    void *s = fresh();
    static int16_t buf[256];
    api->set_param(s, "cmd", "1|src 1;bpm 1200;pads 0 0;pmap 0 36 -1 -1 -1 40 40 40 40;pvel 4 0 64 0 0;prol 4 0 0 3 0;rec 1;play 1");
    long t = 0;
    const uint8_t von[3] = { 0x90, 68 + 5, 20 }, voff[3] = { 0x80, 68 + 5, 0 };
    const uint8_t ron[3] = { 0x90, 68 + 6, 100 }, roff[3] = { 0x80, 68 + 6, 0 };
    RUN_TO(22050);                                        /* step 5 */
    api->on_midi(s, von, 3, MOVE_MIDI_SOURCE_INTERNAL);
    RUN_TO(22050 + 2000);
    api->on_midi(s, voff, 3, MOVE_MIDI_SOURCE_INTERNAL);
    CHECK(stat_of(s, "rn") == 1);
    CHECK((rec_field(s, "b0") & 127) == 64);              /* played softly: the pad's level */
    ons = 0;
    RUN_TO(44100 - 100);                                  /* just before step 9 */
    api->on_midi(s, ron, 3, MOVE_MIDI_SOURCE_INTERNAL);
    RUN_TO(44100 + 5512 - 300);                           /* a 1/16: two 1/32 hits */
    api->on_midi(s, von, 3, MOVE_MIDI_SOURCE_INTERNAL);   /* velocity pad while rolling: the roll's level, silent */
    api->on_midi(s, voff, 3, MOVE_MIDI_SOURCE_INTERNAL);
    RUN_TO(44100 + 11025 - 300);                          /* two more */
    api->on_midi(s, roff, 3, MOVE_MIDI_SOURCE_INTERNAL);
    RUN_TO(44100 + 22050);
    int hits = 0;
    for (int i = 0; i < ons; i++) if (on_note[i] == 40) hits++;
    CHECK(hits == 4);
    CHECK(stat_of(s, "rn") == 5);
    for (int k = 1; k <= 4; k++) {
        char ka[4], kb[4]; snprintf(ka, sizeof ka, "a%d", k); snprintf(kb, sizeof kb, "b%d", k);
        CHECK(((rec_field(s, kb) >> 8) & 127) == 40);
        CHECK((rec_field(s, kb) >> 16) == (rec_field(s, "b1") >> 16));
        CHECK(((rec_field(s, ka) >> 16) & 255) == 8 + (k - 1) / 2);
    }
    CHECK((rec_field(s, "b1") & 127) == 100 && (rec_field(s, "b3") & 127) == 64);
    /* a kit: Shift + a drum pad opens its settings (UI), silent and not recorded */
    api->set_param(s, "cmd", "2|drum 0 1 20");
    const uint8_t shon[3] = { 0xB0, 49, 127 }, shoff[3] = { 0xB0, 49, 0 };
    const uint8_t don[3] = { 0x90, 68, 100 }, doff[3] = { 0x80, 68, 0 };
    ons = 0;
    api->on_midi(s, shon, 3, MOVE_MIDI_SOURCE_INTERNAL);
    api->on_midi(s, don, 3, MOVE_MIDI_SOURCE_INTERNAL);
    RUN_TO(t + 2000);
    api->on_midi(s, doff, 3, MOVE_MIDI_SOURCE_INTERNAL);
    api->on_midi(s, shoff, 3, MOVE_MIDI_SOURCE_INTERNAL);
    for (int i = 0; i < ons; i++) CHECK(on_note[i] != 36);
    CHECK(stat_of(s, "rn") == 5);
    api->destroy_instance(s);
}

/* A roll's hits follow its pad's pressure, from the strike's velocity on; another pad's, a lifting
 * finger's 0 and Full Velocity don't; a velocity pad fixes it for that roll; the UI's copy (rlp) works
 * while none comes by itself */
static int roll_last(void *s) { (void)s; return ons > 0 ? on_vel[ons - 1] : -1; }
static void test_roll_pressure(void) {
    static int16_t buf[256];
    const uint8_t ron[3] = { 0x90, 68 + 6, 40 }, roff[3] = { 0x80, 68 + 6, 0 }, von[3] = { 0x90, 68 + 5, 20 }, voff[3] = { 0x80, 68 + 5, 0 };
    void *s = fresh();
    long t = 0;
    ons = 0;
    api->set_param(s, "cmd", "1|src 1;bpm 1200;pads 0 0;pmap 4 40 40 40 40;pvel 4 0 64 0 0;prol 4 0 0 3 0;rec 1;play 1");
#define AT(pad, v) do { const uint8_t m_[3] = { 0xA0, (uint8_t)(68 + (pad)), (uint8_t)(v) }; api->on_midi(s, m_, 3, MOVE_MIDI_SOURCE_INTERNAL); } while (0)
    RUN_TO(22050 - 100);
    api->on_midi(s, ron, 3, MOVE_MIDI_SOURCE_INTERNAL);
    RUN_TO(22050 + 1000); CHECK(roll_last(s) == 40);                       /* as struck */
    api->set_param(s, "cmd", "2|rlp 6 70"); RUN_TO(t + 2756); CHECK(roll_last(s) == 70);   /* the UI's copy */
    AT(6, 110); RUN_TO(t + 2756); CHECK(roll_last(s) == 110);
    api->set_param(s, "cmd", "3|rlp 6 20"); RUN_TO(t + 2756); CHECK(roll_last(s) == 110);  /* the pad's own comes: not twice */
    AT(6, 3); RUN_TO(t + 2756); CHECK(roll_last(s) == 10);                 /* never to nothing */
    AT(6, 90); AT(6, 0); AT(5, 30); RUN_TO(t + 2756); CHECK(roll_last(s) == 90);
    api->on_midi(s, von, 3, MOVE_MIDI_SOURCE_INTERNAL); api->on_midi(s, voff, 3, MOVE_MIDI_SOURCE_INTERNAL);
    AT(6, 120); RUN_TO(t + 2756); CHECK(roll_last(s) == 64);               /* the velocity pad's, kept */
    api->on_midi(s, roff, 3, MOVE_MIDI_SOURCE_INTERNAL); RUN_TO(t + 6000);
    api->on_midi(s, ron, 3, MOVE_MIDI_SOURCE_INTERNAL); AT(6, 100); RUN_TO(t + 2756 + 600); CHECK(roll_last(s) == 100);   /* a new roll: pressure again */
    api->set_param(s, "cmd", "4|fvel 1"); AT(6, 50); RUN_TO(t + 2756); CHECK(roll_last(s) == 100);
    api->on_midi(s, roff, 3, MOVE_MIDI_SOURCE_INTERNAL);
    api->destroy_instance(s);
}

/* A MOONO track's Delay and LFO Sync follow seque's tempo, not the Move's: seque at 90 on its own
 * clock while the Move says 120; following, the Move's. Its beat: none stopped, seque's playing. */
static void test_moono_tempo(void) {
    void *s = fresh();
    char b[64]; float bpm_seen = 0; double beat = 0;
    host_bpm_now = 120.0f;
    api->set_param(s, "cmd", "1|ping 1;src 1;bpm 900");
    for (int i = 0; i < 4; i++) { int16_t out[256]; api->render_block(s, out, 128); }
    api->get_param(s, "moono_tempo", b, sizeof b); sscanf(b, "%f %lf", &bpm_seen, &beat);
    CHECK(fabsf(bpm_seen - 90.0f) < 0.01f);
    CHECK(beat < 0.0);
    api->set_param(s, "cmd", "2|play 1");
    for (int i = 0; i < 400; i++) { int16_t out[256]; api->render_block(s, out, 128); }   /* ~1.16 s: ~1.7 beats at 90 */
    api->get_param(s, "moono_tempo", b, sizeof b); sscanf(b, "%f %lf", &bpm_seen, &beat);
    CHECK(beat > 1.4 && beat < 2.0);
    api->set_param(s, "cmd", "3|play 0;src 0");
    for (int i = 0; i < 4; i++) { int16_t out[256]; api->render_block(s, out, 128); }
    api->get_param(s, "moono_tempo", b, sizeof b); sscanf(b, "%f %lf", &bpm_seen, &beat);
    CHECK(fabsf(bpm_seen - 120.0f) < 0.01f);
    fprintf(stderr, "moono tempo: own clock 90 -> %s\n", b);
    api->destroy_instance(s);
}

/* A pad's pressure reaches the pads' MOONO track: with Pressure > Filter up, pressing harder
 * opens its filter (brighter), and with no pressure it stays as struck */
static double brightness(int press) {
    void *s = fresh();
    api->set_param(s, "cmd", "1|rout 2 4;pads 2 36");
    api->set_param(s, "mno:2:cutoff", "1.5"); api->set_param(s, "mno:2:press_filt", "10");
    api->set_param(s, "mno:2:a_sustain", "10"); api->set_param(s, "mno:2:dly_mix", "0");
    int16_t out[256];
    for (int i = 0; i < 4; i++) api->render_block(s, out, 128);
    const uint8_t on[3] = { 0x90, 68, 100 }, at[3] = { 0xA0, 68, (uint8_t)(press > 0 ? press : 0) };   /* the first pad */
    api->on_midi(s, on, 3, MOVE_MIDI_SOURCE_INTERNAL);
    double hf = 0, e = 0;
    for (int b = 0; b < 300; b++) {
        if (b == 20 && press > 0) api->on_midi(s, at, 3, MOVE_MIDI_SOURCE_INTERNAL);
        if (b == 20 && press < 0) api->set_param(s, "cmd", "2|mpr 2 127");   /* the UI's copy (no pressure came here) */
        api->render_block(s, out, 128);
        if (b >= 150) for (int k = 2; k < 128; k++) { double d = out[2 * k] - out[2 * k - 2]; hf += d * d; e += (double)out[2 * k] * out[2 * k]; }
    }
    api->destroy_instance(s);
    return e > 0 ? hf / e : 0;
}
static void test_moono_pressure(void) {
    const double plain = brightness(0), pressed = brightness(127), via_ui = brightness(-1);
    fprintf(stderr, "moono pressure: brightness %.4f as struck, %.4f pressed, %.4f via the UI\n", plain, pressed, via_ui);
    CHECK(plain > 0 && pressed > plain * 1.5 && via_ui > plain * 1.5);
}

/* Two pads held on a MOONO track: Mono plays the newer, Duo both (user 2026-12-12: "make sure i
 * can press two pads"). Which pitches sound: the level at each MIDI note's fundamental. */
static void two_pads(const char *voice, const int *pads, int npads, double *lv /* [128] */) {
    void *s = fresh();
    api->set_param(s, "cmd", "1|rout 2 4;pads 2 36");
    api->set_param(s, "mno:2:preset", "0"); api->set_param(s, "mno:2:age", "0"); api->set_param(s, "mno:2:dly_mix", "0");
    api->set_param(s, "mno:2:osc1_wave", "0"); api->set_param(s, "mno:2:osc2_wave", "0");   /* triangles: few overtones */
    api->set_param(s, "mno:2:voice", voice);
    int16_t out[256];
    static float x[128 * 64];
    for (int i = 0; i < 4; i++) api->render_block(s, out, 128);
    for (int k = 0; k < npads; k++) {
        const uint8_t on[3] = { 0x90, (uint8_t)pads[k], 100 };
        api->on_midi(s, on, 3, MOVE_MIDI_SOURCE_INTERNAL);
        for (int i = 0; i < 20; i++) api->render_block(s, out, 128);
    }
    for (int i = 0; i < 60; i++) api->render_block(s, out, 128);
    for (int b = 0; b < 64; b++) { api->render_block(s, out, 128); for (int i = 0; i < 128; i++) x[b * 128 + i] = out[2 * i] / 32768.0f; }
    for (int n = 0; n < 128; n++) {
        double hz = 440.0 * pow(2.0, (n - 69) / 12.0), w = 2 * M_PI * hz / 44100.0, c = 2 * cos(w), s1 = 0, s2 = 0;
        if (hz < 40 || hz > 4000) { lv[n] = 0; continue; }
        for (int i = 0; i < 128 * 64; i++) { double s0 = x[i] + c * s1 - s2; s2 = s1; s1 = s0; }
        lv[n] = 2 * sqrt(fmax(0, s1 * s1 + s2 * s2 - c * s1 * s2)) / (128 * 64);
    }
    api->destroy_instance(s);
}
/* GEARS on a MOONO track: A and B fire together, each its own note (user 2026-12-12: "only one
 * note when the sequence should play two") */
static void gears_levels(const char *voice, double *c3, double *g3) {
    void *s = fresh();
    api->set_param(s, "cmd", "1|ping 1;src 1;bpm 1200;rout 2 4");
    api->set_param(s, "mno:2:preset", "0"); api->set_param(s, "mno:2:age", "0"); api->set_param(s, "mno:2:dly_mix", "0");
    api->set_param(s, "mno:2:osc1_wave", "0"); api->set_param(s, "mno:2:osc2_wave", "0");
    api->set_param(s, "mno:2:voice", voice);
    api->set_param(s, "cmd", "2|poly 2 1 100 8 6 1 1 1 1 3 3 3 3;pn 2 0 48 48 48 48;pn 2 1 55 55 55 55;play 1");
    int16_t out[256];
    static float x[128 * 64];
    for (int i = 0; i < 400; i++) api->render_block(s, out, 128);
    for (int b = 0; b < 64; b++) { api->render_block(s, out, 128); for (int i = 0; i < 128; i++) x[b * 128 + i] = out[2 * i] / 32768.0f; }
    const double hz[2] = { 130.81, 196.0 };
    double r[2];
    for (int k = 0; k < 2; k++) {
        double w = 2 * M_PI * hz[k] / 44100.0, c = 2 * cos(w), s1 = 0, s2 = 0;
        for (int i = 0; i < 128 * 64; i++) { double s0 = x[i] + c * s1 - s2; s2 = s1; s1 = s0; }
        r[k] = 2 * sqrt(fmax(0, s1 * s1 + s2 * s2 - c * s1 * s2)) / (128 * 64);
    }
    *c3 = r[0]; *g3 = r[1];
    api->destroy_instance(s);
}
static void test_moono_gears(void) {
    double mc, mg, dc, dg, pc, pg;
    gears_levels("0", &mc, &mg); gears_levels("1", &dc, &dg); gears_levels("2", &pc, &pg);
    fprintf(stderr, "moono gears (A C3, B G3): Mono %.4f %.4f, Duo %.4f %.4f, Para %.4f %.4f\n", mc, mg, dc, dg, pc, pg);
    CHECK(mc < mg * 0.1);                                                /* Mono: B's (the later) only, as before */
    CHECK(dc > 0.02 && dg > 0.02 && pc > 0.02 && pg > 0.02);             /* Duo, Para: both */
}
static int loudest(const double *lv) { int b = 0; for (int n = 1; n < 128; n++) if (lv[n] > lv[b]) b = n; return b; }
static void test_moono_two_pads(void) {
    static double a[128], b[128], mono[128], duo[128], para[128];
    const int pa = 68, pb = 71, both[2] = { 68, 71 };
    two_pads("0", &pa, 1, a); two_pads("0", &pb, 1, b);
    const int na = loudest(a), nb = loudest(b);
    two_pads("0", both, 2, mono); two_pads("1", both, 2, duo); two_pads("2", both, 2, para);
    fprintf(stderr, "moono two pads (notes %d, %d): Mono %.4f %.4f, Duo %.4f %.4f, Para %.4f %.4f\n", na, nb,
            mono[na], mono[nb], duo[na], duo[nb], para[na], para[nb]);
    CHECK(na != nb);
    CHECK(mono[na] < mono[nb] * 0.2);                                   /* Mono: the newer pad only (what's left: the window's leakage) */
    CHECK(duo[na] > mono[na] * 3 && para[na] > mono[na] * 3);           /* the first pad: sounding, not leakage */
    CHECK(duo[na] > duo[nb] * 0.3 && duo[nb] > duo[na] * 0.3);          /* Duo: both */
    CHECK(para[na] > para[nb] * 0.3 && para[nb] > para[na] * 0.3);      /* Para: both */
}

/* What a MOONO track plays reaches its Moono: every step of a Notes sequence (as Capture writes
 * it), and Gen's line, note for note (user 2026-12-12: a captured Gen, two notes) */
static unsigned ons_after(const char *setup, int blocks) {
    void *s = fresh();
    char b[64]; unsigned n = 0, dr = 0;
    api->set_param(s, "cmd", setup);
    for (int i = 0; i < blocks; i++) { int16_t out[256]; api->render_block(s, out, 128); }
    api->get_param(s, "syn_ons:2", b, sizeof b); sscanf(b, "%u %u", &n, &dr);
    fprintf(stderr, "  ons %u (dropped %u)\n", n, dr);
    api->destroy_instance(s);
    return n;
}
static void test_moono_plays_all(void) {
    char cmd[4096]; int w = snprintf(cmd, sizeof cmd, "1|ping 1;src 1;bpm 1200;rout 2 4;loop 2 0 16");
    const int line[16] = { 64, 62, 60, 62, 62, 64, 62, 64, 60, 64, 65, 65, 65, 69, 65, 67 };
    for (int i = 0; i < 16; i++) w += snprintf(cmd + w, sizeof cmd - w, ";stp 2 %d 100 2 0 0 100 1 0 0 0 %d", i, line[i]);
    snprintf(cmd + w, sizeof cmd - w, ";play 1");
    fprintf(stderr, "moono plays: Notes, 16 steps over ~2 s\n");
    const unsigned notes = ons_after(cmd, 760);
    w = snprintf(cmd, sizeof cmd, "1|ping 1;src 1;bpm 1200;rout 2 4;gl 2 0");
    for (int i = 0; i < 16; i++) w += snprintf(cmd + w, sizeof cmd - w, " %d", line[i]);
    snprintf(cmd + w, sizeof cmd - w, ";gen 2 1 100 2 6 16 0 0 0 0;play 1");
    fprintf(stderr, "moono plays: Gen, its 16-note line\n");
    const unsigned gen = ons_after(cmd, 760);
    CHECK(notes >= 16 && gen >= 16);
}

/* a Moono track in Euclid (Gen, Notes) made a DFAM: its old sequence doesn't play into it (user 2026-12-18:
 * step 5's pitch moved); a pad's note still does */
static void dfam_audio(const char *seq, int dfam, int pad, int16_t *out, int blocks) {
    void *s = fresh();
    char cmd[512];
    snprintf(cmd, sizeof cmd, "1|ping 1;src 1;bpm 1200;rout 2 4;loop 2 0 16%s;play 1", seq);
    api->set_param(s, "mno:2:engine", "moono");
    api->set_param(s, "cmd", cmd);
    if (dfam) api->set_param(s, "mno:2:engine", "dfam");
    for (int b = 0; b < blocks; b++) {
        if (pad && b == 101) api->set_param(s, "cmd", "2|aud 2 49 100 1");   /* (mid-song) */
        memset(out + b * 256, 0, 256 * sizeof *out); api->render_block(s, out + b * 256, 128);
    }
    api->destroy_instance(s);
}
static void test_dfam_own_sequence(void) {
    enum { B = 700 };
    static int16_t own[B * 256], got[B * 256];
    static const char *const SEQ[] = { ";ev 2 0 4 16 0 100 2 6 0 0 0 0 49;ev 2 1 0 16 0 100 2 6 0 0 0 0 55;euc 2 1 0", ";gl 2 0 40 49 52 60;gen 2 1 100 2 6 4 0 0 0 0", ";stp 2 4 100 2 0 0 100 1 0 0 0 49" };
    int loud = 0;
    dfam_audio("", 1, 0, own, B);
    for (int i = 0; i < B * 256; i++) if (abs(own[i]) > loud) loud = abs(own[i]);
    CHECK(loud > 1000);                                   /* (its own steps play) */
    for (int k = 0; k < 3; k++) {
        dfam_audio(SEQ[k], 1, 0, got, B);
        CHECK(!memcmp(own, got, sizeof own));
        int moono = 0;
        dfam_audio(SEQ[k], 0, 0, got, B);
        for (int i = 0; i < B * 256; i++) if (abs(got[i]) > moono) moono = abs(got[i]);
        CHECK(moono > 1000);                              /* (the same sequence plays a Moono) */
    }
    dfam_audio("", 1, 1, got, B);
    CHECK(memcmp(own, got, sizeof own));
    /* its track muted: silent (user 2026-12-18: it played on) */
    int muted = 0;
    dfam_audio(";mute 2 1", 1, 0, got, B);
    for (int i = 0; i < B * 256; i++) if (abs(got[i]) > muted) muted = abs(got[i]);
    CHECK(muted < 10);
}

int main(int argc, char **argv) {
    test_dfam_own_sequence();
    test_moono_plays_all();
    test_moono_two_pads();
    test_moono_gears();
    test_moono_pressure();
    test_moono_tempo();
    test_drum_pads();
    test_roll_pressure();
    test_chord_hold_and_rhythm();
    test_recev_layout();
    test_capture();
    test_follow_record();
    test_recording();
    test_click_audio();
    test_euclid_pads_silent_while_running();
    test_arp_shift_pad_silent();
    test_arp_add_next_round();
    test_arp_end_to_end();
    test_ui_commands(argc > 1 ? argv[1] : "build/ui_cmds.txt");
    if (failures) { fprintf(stderr, "%d failure(s)\n", failures); return 1; }
    printf("plugin tests: all passed\n");
    return 0;
}
