/*
 * Outbound MIDI for the DSP: seque's own FIFO in front of the host's
 * 64-packet external ring (shared with chain modules).
 *
 * Packets are pushed to the host only while it accepts them; anything it
 * refuses stays here, in order, for the next block. Note-offs and other
 * urgent packets go in a separate queue that always drains first.
 *
 * Also keeps the open-note ledger: every note-on sent is recorded, so
 * all_notes_off() can close exactly what is sounding.
 *
 * Lanes: callers address a LANE (seque's track, 0-15); each lane has its
 * own route and its own MIDI channel on the wire (default: lane n = channel
 * n). The ledger is per lane, so two tracks sharing a channel never close
 * each other's notes.
 *
 * Routing: each lane goes to USB (the host's external ring), to Move's own
 * instruments (host->midi_inject_to_move, as if from an external device), or
 * both. Move has its own FIFO, fed only as fast as it accepts. Clock and the
 * full panic sweep go to USB only.
 *
 * Pure (the host send function is injected), allocation-free.
 */
#ifndef SEQUE_MIDI_OUT_H
#define SEQUE_MIDI_OUT_H

#include <stdint.h>

#define MO_QUEUE 2048                    /* packets, power of two (a full panic is 128/channel) */
#define MO_CABLE_EXT 0x20                /* cable 2 (USB-A / USB-C) in byte 0 */

typedef int (*mo_send_fn)(const uint8_t *pkt, int len);   /* host->midi_send_external / midi_inject_to_move */

#define MO_ROUTE_USB  1
#define MO_ROUTE_MOVE 2
#define MO_ROUTE_SYNTH 4                 /* seque's built-in synth: straight in, at the sample */

/* the built-in synth's input: a channel message for track `lane`, `at` samples into the block */
typedef void (*mo_synth_fn)(void *ctx, int lane, int at, uint8_t st, uint8_t d1, uint8_t d2);

typedef struct {
    uint8_t pkt[MO_QUEUE][5];            /* the 4-byte USB-MIDI packet + its lane (0xFF: none) */
    uint32_t head, tail;
} mo_fifo_t;

typedef struct {
    mo_send_fn send;
    mo_send_fn move_send;                /* NULL: Move routing unavailable */
    mo_synth_fn synth;                   /* NULL: no built-in synth */
    void *synth_ctx;
    const int32_t *synth_at;             /* where in the block the engine is (its cur_offset) */
    uint8_t route[16];                   /* MO_ROUTE_* bits per lane (default USB) */
    uint8_t chan[16];                    /* the MIDI channel each lane sends on (default = lane) */
    mo_fifo_t move;                      /* everything routed to Move, in order */
    uint32_t move_sent, move_overflows;
    mo_fifo_t urgent;                    /* note-offs, all-notes-off, clock */
    mo_fifo_t normal;                    /* note-ons, CCs */
    uint32_t open[16][4];                /* sounding notes: bit per note per channel */
    uint16_t used_channels;              /* bit per channel a note-on was ever sent on */
    uint32_t overflows;                  /* packets dropped because a FIFO was full */
    uint32_t sent;
    uint32_t sent_on, sent_off;          /* note-ons / note-offs actually handed to the host */
} midi_out_t;

void mo_init(midi_out_t *m, mo_send_fn send);
void mo_set_move_sender(midi_out_t *m, mo_send_fn move_send);
void mo_set_synth(midi_out_t *m, mo_synth_fn synth, void *ctx, const int32_t *at);
/* Change a lane's route / channel; notes sounding on it are released where they were sent. */
void mo_set_route(midi_out_t *m, int ch, int route);
void mo_set_channel(midi_out_t *m, int lane, int channel);
void mo_note_on(midi_out_t *m, int ch, int note, int vel);
void mo_note_off(midi_out_t *m, int ch, int note);
/* A note-off whether or not the ledger thinks the note is sounding (the stop
 * sweep: gear can hold a note seque already released). Same ordering rule. */
void mo_force_off(midi_out_t *m, int ch, int note);
void mo_cc(midi_out_t *m, int ch, int cc, int val);
/* A CC routed like track `lane` but on wire channel `wire_ch` (0-15), not the
 * lane's own (a device's fixed-channel parameter, e.g. a device's global macros). */
void mo_cc_on(midi_out_t *m, int lane, int wire_ch, int cc, int val);
void mo_all_notes_off(midi_out_t *m);    /* ledger note-offs + CC123 on 16 channels */
void mo_panic(midi_out_t *m);            /* all_notes_off + a note-off for EVERY note on every used channel */
void mo_realtime(midi_out_t *m, uint8_t byte);   /* 0xF8/FA/FB/FC, urgent */
int  mo_open_count(const midi_out_t *m);
int  mo_pending(const midi_out_t *m);
void mo_pump(midi_out_t *m);             /* call once per render block */

#endif
