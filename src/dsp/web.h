/*
 * The browser page (Schwung's Tool tab, move.local:7700, web_ui.html): a mailbox between it and
 * seque's UI, both of which only reach seque through the DSP's parameters.
 *
 *   UI  -> "web_state" (set): the page's snapshot, a flat JSON object of strings; the manager
 *          reads it as get_param("state"), rui_poll's rev says when it changed
 *   page -> "web" (set): a command (JSON), queued; the UI takes them as get_param("web_in")
 *
 * Every entry point runs on the SPI thread (set_param / get_param), so no locks. Pure, tested.
 */
#ifndef SEQUE_WEB_H
#define SEQUE_WEB_H
#include <stdint.h>

#define WEB_STATE_MAX 60000          /* under the param channel's 64 KB */
#define WEB_IN_N 4                   /* commands waiting for the UI */
#define WEB_IN_MAX 32768             /* a command (a device's whole profile fits) */

typedef struct {
    char state[WEB_STATE_MAX];
    int state_len;
    uint32_t rev;                    /* bumps with each new snapshot */
    char in[WEB_IN_N][WEB_IN_MAX];
    int in_len[WEB_IN_N];
    unsigned head, tail;             /* queued: tail..head */
    uint32_t dropped;                /* commands refused (full, or too long) */
} web_t;

void web_init(web_t *w);
int web_set_state(web_t *w, const char *json);          /* 0 = too long: the old one stays */
int web_get_state(const web_t *w, char *buf, int buf_len);
int web_push(web_t *w, const char *cmd);                 /* 0 = refused */
int web_pop(web_t *w, char *buf, int buf_len);           /* the oldest command (taken), or "" */
int web_poll(const web_t *w, char *buf, int buf_len);    /* rui_poll: "rev:0:0:0" */
#endif
