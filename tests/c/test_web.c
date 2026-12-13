/* Native tests for the browser page's mailbox. Build: scripts/test.sh */
#include <stdio.h>
#include <string.h>
#include <stdlib.h>
#include "../../src/dsp/web.h"

static int failures = 0;
#define CHECK(c) do { if (!(c)) { failures++; fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #c); } } while (0)

int main(void) {
    static web_t w;
    char buf[WEB_IN_MAX + 8];
    web_init(&w);
    CHECK(web_get_state(&w, buf, sizeof buf) == 2 && strcmp(buf, "{}") == 0);
    web_poll(&w, buf, sizeof buf); CHECK(strcmp(buf, "0:0:0:0") == 0);
    CHECK(web_set_state(&w, "{\"a\":\"1\"}") == 1 && w.rev == 1);
    CHECK(web_get_state(&w, buf, sizeof buf) > 0 && strcmp(buf, "{\"a\":\"1\"}") == 0);
    CHECK(web_get_state(&w, buf, 4) == -1);                 /* a reader's buffer too small: nothing */
    web_poll(&w, buf, sizeof buf); CHECK(strcmp(buf, "1:0:0:0") == 0);

    char *big = malloc(WEB_STATE_MAX + 1); memset(big, 'x', WEB_STATE_MAX); big[WEB_STATE_MAX] = 0;
    CHECK(web_set_state(&w, big) == 0 && w.rev == 1);       /* too long: the old snapshot stays */
    CHECK(web_get_state(&w, buf, sizeof buf) > 0 && strcmp(buf, "{\"a\":\"1\"}") == 0);
    free(big);

    CHECK(web_pop(&w, buf, sizeof buf) == 0 && buf[0] == 0);
    CHECK(web_push(&w, "one") && web_push(&w, "two") && web_push(&w, "three") && web_push(&w, "four"));
    CHECK(web_push(&w, "five") == 0 && w.dropped == 1);     /* full */
    CHECK(web_push(&w, "") == 0);
    CHECK(web_pop(&w, buf, 3) == -1);                       /* too small: stays queued */
    CHECK(web_pop(&w, buf, sizeof buf) == 3 && strcmp(buf, "one") == 0);
    CHECK(web_push(&w, "five") == 1);                       /* room again, wraps round */
    const char *want[] = { "two", "three", "four", "five" };
    for (int i = 0; i < 4; i++) { CHECK(web_pop(&w, buf, sizeof buf) > 0 && strcmp(buf, want[i]) == 0); }
    CHECK(web_pop(&w, buf, sizeof buf) == 0);

    char *cmd = malloc(WEB_IN_MAX); memset(cmd, 'c', WEB_IN_MAX - 1); cmd[WEB_IN_MAX - 1] = 0;
    CHECK(web_push(&w, cmd) == 1);                          /* the longest that fits */
    CHECK(web_pop(&w, buf, sizeof buf) == WEB_IN_MAX - 1);
    free(cmd);

    if (failures) { fprintf(stderr, "web tests: %d failed\n", failures); return 1; }
    puts("web tests: all passed");
    return 0;
}
