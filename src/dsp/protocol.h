/*
 * UI -> DSP command batches. Mirror of src/lib/protocol.mjs.
 *
 *   "<seq>|<op> <int>...;<op> <int>...;..."
 *
 * A batch is applied only when seq == *ack + 1; *ack then advances. Anything
 * else (a duplicate resend, or a batch after a lost one) is ignored, so the
 * UI's resend logic can never reorder or double-apply commands.
 *
 * Pure and allocation-free: safe on the audio thread, unit-tested natively.
 */
#ifndef SEQUE_PROTOCOL_H
#define SEQUE_PROTOCOL_H

#include <stdint.h>

#define PROTO_MAX_ARGS 24
#define PROTO_MAX_OP   8

typedef void (*proto_cmd_fn)(void *ctx, const char *op, const int32_t *args, int nargs);

enum {
    PROTO_APPLIED   = 1,
    PROTO_IGNORED   = 0,   /* duplicate or out of order: not an error */
    PROTO_MALFORMED = -1,
};

int proto_apply_batch(const char *text, uint32_t *ack, proto_cmd_fn fn, void *ctx);

#endif
