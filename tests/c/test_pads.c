/* Native tests for live pads: notes, chords, strum, release. Build: scripts/test.sh */
#include <stdio.h>
#include <string.h>
#include "../../src/dsp/pads.h"

static int failures = 0;
#define CHECK(c) do { if (!(c)) { failures++; fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #c); } } while (0)

static uint8_t wire[4096][4];
static int nwire = 0;
static int fake_send(const uint8_t *pk, int len) { if (len != 4 || nwire >= 4096) return 0; memcpy(wire[nwire++], pk, 4); return 4; }
static int count(uint8_t type) { int n = 0; for (int i = 0; i < nwire; i++) if ((wire[i][1] & 0xF0) == type) n++; return n; }

int main(void) {
    midi_out_t out; pads_t p;
    mo_init(&out, fake_send);
    pads_init(&p, &out);

    pads_press(&p, 0, 100);                           /* channel off: nothing */
    mo_pump(&out);
    CHECK(nwire == 0);

    pads_set_channel(&p, 2);
    pads_set_note(&p, 0, 60);
    pads_press(&p, 0, 100); pads_release(&p, 0);
    mo_pump(&out);
    CHECK(count(0x90) == 1 && count(0x80) == 1 && wire[0][1] == 0x92 && wire[0][2] == 60);

    /* chord, no strum: all three at once; release closes all three */
    nwire = 0;
    const int32_t c[3] = { 60, 64, 67 };
    pads_set_chord(&p, 5, c, 3);
    pads_press(&p, 5, 90);
    mo_pump(&out);
    CHECK(count(0x90) == 3);
    pads_release(&p, 5);
    mo_pump(&out);
    CHECK(count(0x80) == 3 && mo_open_count(&out) == 0);

    /* strum 1000 samples: notes 2 and 3 wait */
    nwire = 0;
    pads_set_strum(&p, 1000);
    pads_press(&p, 5, 90);
    mo_pump(&out);
    CHECK(count(0x90) == 1);
    pads_block(&p, 1000); mo_pump(&out);
    CHECK(count(0x90) == 2);
    pads_block(&p, 1000); mo_pump(&out);
    CHECK(count(0x90) == 3);

    /* releasing mid-strum cancels the rest and closes what started */
    nwire = 0;
    pads_release(&p, 5); mo_pump(&out);
    pads_press(&p, 5, 90); pads_block(&p, 500); pads_release(&p, 5);
    pads_block(&p, 5000); mo_pump(&out);
    CHECK(count(0x90) == 1 && mo_open_count(&out) == 0);

    /* the map changes while a pad is held: its release still closes what it played */
    nwire = 0;
    pads_set_strum(&p, 0);
    pads_press(&p, 5, 90);
    pads_set_note(&p, 5, 40);
    pads_release(&p, 5); mo_pump(&out);
    CHECK(mo_open_count(&out) == 0);

    /* changing channel releases everything held */
    pads_press(&p, 5, 90); pads_press(&p, 0, 90);
    pads_set_channel(&p, -1); mo_pump(&out);
    CHECK(mo_open_count(&out) == 0);

    if (failures) { fprintf(stderr, "%d failure(s)\n", failures); return 1; }
    printf("pads tests: all passed\n");
    return 0;
}
