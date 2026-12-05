/* Native tests for POLY's rhythm logic (mirror of tests/poly.test.mjs). Build: scripts/test.sh */
#include <stdio.h>
#include "../../src/dsp/poly.h"

static int failures = 0;
#define CHECK(c) do { if (!(c)) { failures++; fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #c); } } while (0)

int main(void) {
    const int div[4] = { 1, 2, 3, 5 }, route[4] = { 1, 2, 1, 2 };
    /* tick 0: all; 1: ÷1 -> S1; 2: ÷1 + ÷2 -> both; 3: ÷1 + ÷3 -> S1; 5: ÷1 + ÷5 -> both */
    CHECK(poly_fires(div, route, 0) == 3);
    CHECK(poly_fires(div, route, 1) == 1);
    CHECK(poly_fires(div, route, 2) == 3);
    CHECK(poly_fires(div, route, 3) == 1);
    CHECK(poly_fires(div, route, 5) == 3);
    const int off[4] = { 0, 0, 0, 0 };
    CHECK(poly_fires(div, off, 0) == 0);
    const int only2[4] = { 0, 2, 0, 0 }, d4[4] = { 1, 4, 1, 1 };
    CHECK(poly_fires(d4, only2, 4) == 2 && poly_fires(d4, only2, 5) == 0);
    CHECK(poly_fires(div, route, -1) == 0);
    /* the cycle (as tests/poly.test.mjs) */
    const int r1[4] = { 1, 0, 0, 0 }, d1[4] = { 1, 1, 1, 1 }, d3[4] = { 3, 1, 1, 1 };
    CHECK(poly_cycle_ticks(d1, r1, 1000) == 4);
    CHECK(poly_cycle_ticks(d3, r1, 1000) == 12);
    const int d23[4] = { 2, 3, 1, 1 }, r12[4] = { 1, 2, 0, 0 };
    CHECK(poly_cycle_ticks(d23, r12, 1000) == 24);
    CHECK(poly_cycle_ticks(d23, r12, 10) == 10);
    if (failures) { fprintf(stderr, "test_poly: %d failure(s)\n", failures); return 1; }
    printf("test_poly: ok\n");
    return 0;
}
