/* Native unit tests for the DSP's pure parts. Build: scripts/test.sh */
#include <stdio.h>
#include <string.h>

#include "../../src/dsp/protocol.h"
#include "../../src/dsp/midi_out.h"

static int failures = 0;
#define CHECK(cond) do { if (!(cond)) { failures++; \
    fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond); } } while (0)

/* ---- protocol ---- */

static char got[512];
static void record(void *ctx, const char *op, const int32_t *a, int n) {
    (void)ctx;
    char buf[64];
    int k = snprintf(buf, sizeof buf, "%s", op);
    for (int i = 0; i < n; i++) k += snprintf(buf + k, sizeof buf - k, " %d", a[i]);
    strcat(got, buf); strcat(got, ";");
}

static void test_protocol(void) {
    uint32_t ack = 0;
    got[0] = 0;
    CHECK(proto_apply_batch("1|ping 5;non 0 60 -1", &ack, record, NULL) == PROTO_APPLIED);
    CHECK(ack == 1);
    CHECK(strcmp(got, "ping 5;non 0 60 -1;") == 0);

    got[0] = 0;
    CHECK(proto_apply_batch("1|ping 6", &ack, record, NULL) == PROTO_IGNORED);   /* duplicate */
    CHECK(proto_apply_batch("3|ping 6", &ack, record, NULL) == PROTO_IGNORED);   /* gap */
    CHECK(got[0] == 0 && ack == 1);

    CHECK(proto_apply_batch("2|", &ack, record, NULL) == PROTO_APPLIED);         /* keepalive */
    CHECK(ack == 2);

    /* A malformed batch applies nothing, not even its valid first command. */
    got[0] = 0;
    CHECK(proto_apply_batch("3|ping 1;BAD", &ack, record, NULL) == PROTO_MALFORMED);
    CHECK(got[0] == 0 && ack == 2);
    CHECK(proto_apply_batch("x|ping", &ack, record, NULL) == PROTO_MALFORMED);
    CHECK(proto_apply_batch("3|toolongopname", &ack, record, NULL) == PROTO_MALFORMED);
    CHECK(proto_apply_batch("3|a 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25", &ack, record, NULL) == PROTO_MALFORMED);
}

/* ---- midi_out ---- */

static uint8_t wire[4096][4];
static int wire_n = 0, host_room = 1 << 30;
static int fake_send(const uint8_t *p, int len) {
    if (len != 4 || host_room <= 0) return 0;
    host_room--;
    memcpy(wire[wire_n++], p, 4);
    return 4;
}
static void reset_wire(int room) { wire_n = 0; host_room = room; }

static void test_midi_out(void) {
    static midi_out_t m;
    mo_init(&m, fake_send);

    reset_wire(1 << 30);
    mo_note_on(&m, 0, 60, 100);
    mo_pump(&m);
    CHECK(wire_n == 1);
    CHECK(wire[0][0] == 0x29 && wire[0][1] == 0x90 && wire[0][2] == 60);   /* cable 2 */
    CHECK(mo_open_count(&m) == 1);

    /* Host full: packets wait, in order, and go out later. */
    reset_wire(0);
    mo_note_on(&m, 1, 62, 90);
    mo_note_on(&m, 1, 64, 90);
    mo_pump(&m);
    CHECK(wire_n == 0 && mo_pending(&m) == 2);
    host_room = 1 << 30;
    mo_pump(&m);
    CHECK(wire_n == 2 && wire[0][2] == 62 && wire[1][2] == 64);

    /* A note-off must never overtake its own still-queued note-on. */
    reset_wire(0);
    mo_note_on(&m, 2, 70, 80);
    mo_note_off(&m, 2, 70);
    host_room = 1 << 30;
    mo_pump(&m);
    CHECK(wire_n == 2 && wire[0][1] == 0x92 && wire[1][1] == 0x82);

    /* Panic closes every sounding note and sends CC123 on all channels. */
    reset_wire(1 << 30);
    mo_all_notes_off(&m);
    mo_pump(&m);
    CHECK(mo_open_count(&m) == 0);
    int offs = 0, cc123 = 0;
    for (int i = 0; i < wire_n; i++) {
        if ((wire[i][1] & 0xF0) == 0x80) offs++;
        if ((wire[i][1] & 0xF0) == 0xB0 && wire[i][2] == 123) cc123++;
    }
    CHECK(offs == 3);        /* 0/60, 1/62, 1/64 were open */
    CHECK(cc123 == 16);

    /* Panic with a queued note-on: it is dropped, never sent after the panic. */
    reset_wire(0);
    mo_note_on(&m, 3, 40, 100);
    mo_all_notes_off(&m);
    host_room = 1 << 30;
    mo_pump(&m);
    for (int i = 0; i < wire_n; i++) CHECK((wire[i][1] & 0xF0) != 0x90);
    CHECK(mo_open_count(&m) == 0);
}

/* A fake Move inject ring: small, and it can refuse. */
static uint8_t mv[4096][4];
static int mv_n = 0, mv_room = 1 << 30;
static int fake_move(const uint8_t *p, int len) {
    if (len != 4 || mv_room <= 0 || mv_n >= 4096) return 0;
    memcpy(mv[mv_n++], p, 4); mv_room--;
    return 4;
}
static int count_in(uint8_t (*w)[4], int n, uint8_t type) { int c = 0; for (int i = 0; i < n; i++) if ((w[i][1] & 0xF0) == type) c++; return c; }

static void test_routing(void) {
    midi_out_t m;
    reset_wire(1 << 30); mv_n = 0; mv_room = 1 << 30;
    mo_init(&m, fake_send);
    mo_set_move_sender(&m, fake_move);

    /* default: USB only */
    mo_note_on(&m, 0, 60, 100); mo_pump(&m);
    CHECK(count_in(wire, wire_n, 0x90) == 1 && mv_n == 0);

    /* switching channel 0 to Move releases the USB note first, then plays on Move */
    mo_set_route(&m, 0, MO_ROUTE_MOVE);
    mo_pump(&m);
    CHECK(count_in(wire, wire_n, 0x80) == 1);
    mo_note_on(&m, 0, 62, 90); mo_note_off(&m, 0, 62); mo_pump(&m);
    CHECK(mv_n == 2 && mv[0][1] == 0x90 && mv[1][1] == 0x80 && (mv[0][0] & 0xF0) == 0x20);
    CHECK(count_in(wire, wire_n, 0x90) == 1);   /* nothing new on USB */

    /* both */
    mo_set_route(&m, 1, MO_ROUTE_USB | MO_ROUTE_MOVE);
    int w0 = wire_n, m0 = mv_n;
    mo_note_on(&m, 1, 64, 80); mo_pump(&m);
    CHECK(wire_n == w0 + 1 && mv_n == m0 + 1);

    /* Move refuses: packets wait in order, nothing lost */
    mv_room = 0; m0 = mv_n;
    mo_note_on(&m, 0, 65, 100); mo_note_off(&m, 0, 65); mo_pump(&m);
    CHECK(mv_n == m0 && mo_pending(&m) == 2);
    mv_room = 1 << 30; mo_pump(&m);
    CHECK(mv_n == m0 + 2 && mv[m0][1] == 0x90 && mv[m0 + 1][1] == 0x80);

    /* all notes off reaches Move: open notes closed, CC123 on routed channels; clock stays on USB */
    m0 = mv_n;
    mo_note_on(&m, 0, 67, 100); mo_pump(&m);
    mo_realtime(&m, 0xF8);
    mo_all_notes_off(&m); mo_pump(&m);
    int offs = 0, cc123 = 0, clock = 0;
    for (int i = m0; i < mv_n; i++) {
        if ((mv[i][1] & 0xF0) == 0x80) offs++;
        if ((mv[i][1] & 0xF0) == 0xB0 && mv[i][2] == 123) cc123++;
        if (mv[i][1] == 0xF8) clock++;
    }
    CHECK(offs == 2 && cc123 == 2 && clock == 0);   /* notes 67 (ch0) and 64 (ch1); channels 0 and 1 */
    CHECK(mo_open_count(&m) == 0);

    /* no Move sender (older host): Move routing quietly does nothing */
    midi_out_t n;
    mo_init(&n, fake_send);
    mo_set_route(&n, 0, MO_ROUTE_MOVE);
    mo_note_on(&n, 0, 60, 100);
    CHECK(mo_open_count(&n) == 0 && mo_pending(&n) == 0);
}

/* A lane (track) sends on its own MIDI channel; two tracks on one channel keep
 * their own notes; changing the channel closes the old one's notes first. */
static void test_lane_channels(void) {
    midi_out_t m;
    mo_init(&m, fake_send);
    wire_n = 0;
    mo_set_channel(&m, 6, 1);                        /* track 7 on channel 2 */
    mo_note_on(&m, 6, 60, 100); mo_pump(&m);
    CHECK(wire_n == 1 && wire[0][1] == 0x91);
    mo_note_on(&m, 1, 60, 100); mo_pump(&m);         /* track 2, also channel 2, same note */
    CHECK(mo_open_count(&m) == 2);                   /* each track keeps its own note */
    mo_set_channel(&m, 6, 4);                        /* track 7 moves: its note closes on channel 2 */
    mo_pump(&m);
    CHECK(wire[wire_n - 1][1] == 0x81 && wire[wire_n - 1][2] == 60);
    mo_note_off(&m, 6, 60); mo_pump(&m);             /* nothing left on track 7 */
    CHECK(mo_open_count(&m) == 1);
    mo_note_on(&m, 6, 62, 90); mo_pump(&m);
    CHECK(wire[wire_n - 1][1] == 0x94);
    mo_all_notes_off(&m); mo_pump(&m);
    CHECK(mo_open_count(&m) == 0);
}

int main(void) {
    test_routing();
    test_lane_channels();
    test_protocol();
    test_midi_out();
    if (failures) { fprintf(stderr, "%d failure(s)\n", failures); return 1; }
    printf("dsp tests: all passed\n");
    return 0;
}
