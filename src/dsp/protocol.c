#include "protocol.h"

#include <stddef.h>

static int is_digit(char c) { return c >= '0' && c <= '9'; }
static int is_lower(char c) { return c >= 'a' && c <= 'z'; }

/* Parse an unsigned decimal; returns pointer past it, or NULL. */
static const char *parse_u32(const char *p, uint32_t *out) {
    if (!is_digit(*p)) return NULL;
    uint64_t v = 0;
    while (is_digit(*p)) {
        v = v * 10 + (uint64_t)(*p - '0');
        if (v > 0xFFFFFFFFu) return NULL;
        p++;
    }
    *out = (uint32_t)v;
    return p;
}

static const char *parse_i32(const char *p, int32_t *out) {
    int neg = 0;
    if (*p == '-') { neg = 1; p++; }
    uint32_t u;
    p = parse_u32(p, &u);
    if (!p || u > 0x7FFFFFFFu) return NULL;
    *out = neg ? -(int32_t)u : (int32_t)u;
    return p;
}

/* Validate one command at p (up to ';' or end). If fn is set, deliver it. */
static const char *one_command(const char *p, proto_cmd_fn fn, void *ctx) {
    char op[PROTO_MAX_OP + 1];
    int n = 0;
    while (is_lower(*p)) {
        if (n == PROTO_MAX_OP) return NULL;
        op[n++] = *p++;
    }
    if (n == 0) return NULL;
    op[n] = '\0';

    int32_t args[PROTO_MAX_ARGS];
    int nargs = 0;
    while (*p == ' ') {
        p++;
        if (nargs == PROTO_MAX_ARGS) return NULL;
        p = parse_i32(p, &args[nargs]);
        if (!p) return NULL;
        nargs++;
    }
    if (*p != ';' && *p != '\0') return NULL;
    if (fn) fn(ctx, op, args, nargs);
    return p;
}

/* Walk every command; deliver only if fn is set. */
static int walk(const char *p, proto_cmd_fn fn, void *ctx) {
    if (*p == '\0') return 1;          /* an empty batch is valid (keepalive) */
    for (;;) {
        p = one_command(p, fn, ctx);
        if (!p) return 0;
        if (*p == '\0') return 1;
        p++;                            /* skip ';' */
    }
}

int proto_apply_batch(const char *text, uint32_t *ack, proto_cmd_fn fn, void *ctx) {
    if (!text || !ack) return PROTO_MALFORMED;
    uint32_t seq;
    const char *p = parse_u32(text, &seq);
    if (!p || *p != '|') return PROTO_MALFORMED;
    p++;
    if (seq != *ack + 1) return PROTO_IGNORED;
    /* Validate the whole batch first, so a bad one applies nothing. */
    if (!walk(p, NULL, NULL)) return PROTO_MALFORMED;
    walk(p, fn, ctx);
    *ack = seq;
    return PROTO_APPLIED;
}
