#include "midi_out.h"

#include <string.h>

#define CIN_NOTE_OFF 0x08
#define CIN_NOTE_ON  0x09
#define CIN_CC       0x0B

static uint32_t fifo_count(const mo_fifo_t *f) { return f->head - f->tail; }

/* Queue a packet. A channel message (`lane` 0-15) goes out on that lane's
 * MIDI channel; the lane is kept beside it for the ledger. */
static int fifo_push(midi_out_t *m, mo_fifo_t *f, uint8_t cin, uint8_t s, uint8_t d1, uint8_t d2, int lane) {
    if (fifo_count(f) >= MO_QUEUE) { if (f == &m->move) m->move_overflows++; else m->overflows++; return 0; }
    uint8_t *p = f->pkt[f->head & (MO_QUEUE - 1)];
    p[0] = (uint8_t)(MO_CABLE_EXT | cin);
    p[1] = lane >= 0 ? (uint8_t)((s & 0xF0) | (m->chan[lane & 15] & 15)) : s;
    p[2] = d1; p[3] = d2;
    p[4] = lane >= 0 ? (uint8_t)(lane & 15) : 0xFF;
    f->head++;
    return 1;
}

static int clamp7(int v) { return v < 0 ? 0 : (v > 127 ? 127 : v); }

/* A channel message, to wherever its channel is routed. `q` is the USB queue
 * to use. Succeeds if it was queued for at least one destination. */
static int route_push(midi_out_t *m, mo_fifo_t *q, uint8_t cin, uint8_t s, uint8_t d1, uint8_t d2) {
    const int lane = s & 15, r = m->route[lane];
    int ok = 0;
    if (r & MO_ROUTE_USB) ok |= fifo_push(m, q, cin, s, d1, d2, lane);
    if ((r & MO_ROUTE_MOVE) && m->move_send) ok |= fifo_push(m, &m->move, cin, s, d1, d2, lane);
    if ((r & MO_ROUTE_SYNTH) && m->synth) { m->synth(m->synth_ctx, lane, m->synth_at ? *m->synth_at : 0, s, d1, d2); ok = 1; }
    return ok;
}

static int is_open(const midi_out_t *m, int ch, int note) {
    return (m->open[ch][note >> 5] >> (note & 31)) & 1u;
}

static void set_open(midi_out_t *m, int ch, int note, int on) {
    uint32_t bit = 1u << (note & 31);
    if (on) m->open[ch][note >> 5] |= bit; else m->open[ch][note >> 5] &= ~bit;
}

void mo_init(midi_out_t *m, mo_send_fn send) {
    memset(m, 0, sizeof(*m));
    m->send = send;
    for (int ch = 0; ch < 16; ch++) { m->route[ch] = MO_ROUTE_USB; m->chan[ch] = (uint8_t)ch; }
}

void mo_set_move_sender(midi_out_t *m, mo_send_fn move_send) { m->move_send = move_send; }
void mo_set_synth(midi_out_t *m, mo_synth_fn synth, void *ctx, const int32_t *at) { m->synth = synth; m->synth_ctx = ctx; m->synth_at = at; }

void mo_set_route(midi_out_t *m, int ch, int route) {
    ch &= 15;
    route &= MO_ROUTE_USB | MO_ROUTE_MOVE | MO_ROUTE_SYNTH;
    if (route == m->route[ch]) return;
    for (int n = 0; n < 128; n++) if (is_open(m, ch, n)) mo_note_off(m, ch, n);   /* old route */
    m->route[ch] = (uint8_t)route;
}

void mo_set_channel(midi_out_t *m, int lane, int channel) {
    lane &= 15; channel &= 15;
    if (channel == m->chan[lane]) return;
    for (int n = 0; n < 128; n++) if (is_open(m, lane, n)) mo_note_off(m, lane, n);   /* on the old channel */
    m->chan[lane] = (uint8_t)channel;
}

void mo_note_on(midi_out_t *m, int ch, int note, int vel) {
    ch &= 15; note = clamp7(note); vel = clamp7(vel);
    if (vel == 0) { mo_note_off(m, ch, note); return; }
    /* Retrigger: close the old note first so the synth sees a clean pair. */
    if (is_open(m, ch, note)) mo_note_off(m, ch, note);
    if (route_push(m, &m->normal, CIN_NOTE_ON, (uint8_t)(0x90 | ch), (uint8_t)note, (uint8_t)vel)) {
        set_open(m, ch, note, 1);
        m->used_channels |= (uint16_t)(1u << ch);
    }
}

void mo_note_off(midi_out_t *m, int ch, int note) {
    ch &= 15; note = clamp7(note);
    if (!is_open(m, ch, note)) return;
    /* ORDER: a note-off may only jump ahead when nothing normal is waiting.
     * Otherwise its own note-on may still be queued, and an off sent before
     * its on leaves the note stuck. */
    mo_fifo_t *q = fifo_count(&m->normal) ? &m->normal : &m->urgent;
    /* Only forget the note once its note-off is safely queued. */
    if (route_push(m, q, CIN_NOTE_OFF, (uint8_t)(0x80 | ch), (uint8_t)note, 0))
        set_open(m, ch, note, 0);
}

void mo_force_off(midi_out_t *m, int ch, int note) {
    ch &= 15; note = clamp7(note);
    mo_fifo_t *q = fifo_count(&m->normal) ? &m->normal : &m->urgent;
    if (route_push(m, q, CIN_NOTE_OFF, (uint8_t)(0x80 | ch), (uint8_t)note, 0))
        set_open(m, ch, note, 0);
}

void mo_cc(midi_out_t *m, int ch, int cc, int val) {
    route_push(m, &m->normal, CIN_CC, (uint8_t)(0xB0 | (ch & 15)), (uint8_t)clamp7(cc), (uint8_t)clamp7(val));
}

void mo_cc_on(midi_out_t *m, int lane, int wire_ch, int cc, int val) {
    const int r = m->route[lane & 15];
    const uint8_t s = (uint8_t)(0xB0 | (wire_ch & 15));
    if (r & MO_ROUTE_USB) fifo_push(m, &m->normal, CIN_CC, s, (uint8_t)clamp7(cc), (uint8_t)clamp7(val), -1);
    if ((r & MO_ROUTE_MOVE) && m->move_send) fifo_push(m, &m->move, CIN_CC, s, (uint8_t)clamp7(cc), (uint8_t)clamp7(val), -1);
}

void mo_all_notes_off(midi_out_t *m) {
    /* Empty the normal queue. Unsent note-ons never sounded: forget them.
     * Unsent note-offs must still go out: move them to the urgent queue. */
    while (fifo_count(&m->normal)) {
        uint8_t *p = m->normal.pkt[m->normal.tail & (MO_QUEUE - 1)];
        m->normal.tail++;
        int ch = p[4] & 15, type = p[1] & 0xF0;           /* the lane, not the wire channel */
        if (type == 0x90) {
            /* Never reached USB. If it also went to Move it may sound there:
             * the ledger off below still closes it (on Move only). */
            if (!((m->route[ch] & MO_ROUTE_MOVE) && m->move_send)) set_open(m, ch, p[2], 0);
        } else if (type == 0x80) {
            fifo_push(m, &m->urgent, CIN_NOTE_OFF, p[1], p[2], 0, -1);   /* already on its wire channel */
        }
    }
    for (int ch = 0; ch < 16; ch++)
        for (int n = 0; n < 128; n++)
            if (is_open(m, ch, n)) mo_note_off(m, ch, n);
    for (int ch = 0; ch < 16; ch++) {
        fifo_push(m, &m->urgent, CIN_CC, 0xB0, 123, 0, ch);
        if ((m->route[ch] & MO_ROUTE_MOVE) && m->move_send)
            fifo_push(m, &m->move, CIN_CC, 0xB0, 123, 0, ch);
        if ((m->route[ch] & MO_ROUTE_SYNTH) && m->synth)
            m->synth(m->synth_ctx, ch, 0, (uint8_t)(0xB0 | ch), 123, 0);
    }
}

void mo_panic(midi_out_t *m) {
    mo_all_notes_off(m);
    /* Gear can hold notes seque no longer knows about (a lost packet, a MIDI
     * loop, a module reload). A note-off for every note clears all of it;
     * CC 123 alone is ignored by some synths. */
    for (int ch = 0; ch < 16; ch++) {
        if (!(m->used_channels & (1u << ch))) continue;
        for (int n = 0; n < 128; n++)
            fifo_push(m, &m->urgent, CIN_NOTE_OFF, 0x80, (uint8_t)n, 0, ch);
    }
}

void mo_realtime(midi_out_t *m, uint8_t byte) {
    fifo_push(m, &m->urgent, 0x0F, byte, 0, 0, -1);
}

int mo_open_count(const midi_out_t *m) {
    int c = 0;
    for (int ch = 0; ch < 16; ch++)
        for (int w = 0; w < 4; w++) c += __builtin_popcount(m->open[ch][w]);
    return c;
}

int mo_pending(const midi_out_t *m) {
    return (int)(fifo_count(&m->urgent) + fifo_count(&m->normal) + fifo_count(&m->move));
}

static int drain(midi_out_t *m, mo_fifo_t *f) {
    while (fifo_count(f)) {
        if (!m->send || m->send(f->pkt[f->tail & (MO_QUEUE - 1)], 4) == 0) return 0;  /* host full */
        const uint8_t type = f->pkt[f->tail & (MO_QUEUE - 1)][1] & 0xF0;
        if (type == 0x90) m->sent_on++;
        else if (type == 0x80) m->sent_off++;
        f->tail++;
        m->sent++;
    }
    return 1;
}

/* Move: hand packets over while it accepts them (its ring is small and only
 * drains when Move's MIDI input is idle). */
static void drain_move(midi_out_t *m) {
    while (fifo_count(&m->move) && m->move_send) {
        if (m->move_send(m->move.pkt[m->move.tail & (MO_QUEUE - 1)], 4) == 0) return;
        m->move.tail++;
        m->move_sent++;
    }
}

void mo_pump(midi_out_t *m) {
    if (drain(m, &m->urgent)) drain(m, &m->normal);
    drain_move(m);
}
