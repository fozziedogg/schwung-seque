#include "web.h"
#include <stdio.h>
#include <string.h>

void web_init(web_t *w) { memset(w, 0, sizeof *w); }

int web_set_state(web_t *w, const char *json) {
    const size_t n = strlen(json);
    if (n >= WEB_STATE_MAX) return 0;
    memcpy(w->state, json, n + 1);
    w->state_len = (int)n;
    w->rev++;
    return 1;
}

int web_get_state(const web_t *w, char *buf, int buf_len) {
    if (!w->state_len) return snprintf(buf, (size_t)buf_len, "{}");
    if (w->state_len >= buf_len) return -1;
    memcpy(buf, w->state, (size_t)w->state_len + 1);
    return w->state_len;
}

int web_push(web_t *w, const char *cmd) {
    const size_t n = strlen(cmd);
    if (!n || n >= WEB_IN_MAX || w->head - w->tail >= WEB_IN_N) { w->dropped++; return 0; }
    const unsigned i = w->head % WEB_IN_N;
    memcpy(w->in[i], cmd, n + 1);
    w->in_len[i] = (int)n;
    w->head++;
    return 1;
}

int web_pop(web_t *w, char *buf, int buf_len) {
    if (w->head == w->tail) { buf[0] = 0; return 0; }
    const unsigned i = w->tail % WEB_IN_N;
    if (w->in_len[i] >= buf_len) return -1;            /* left queued: the reader's buffer is too small */
    memcpy(buf, w->in[i], (size_t)w->in_len[i] + 1);
    w->tail++;
    return w->in_len[i];
}

int web_poll(const web_t *w, char *buf, int buf_len) { return snprintf(buf, (size_t)buf_len, "%u:0:0:0", w->rev); }
