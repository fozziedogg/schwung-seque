/* Native tests for the Euclid pattern and combine rules. Build: scripts/test.sh */
#include <stdio.h>
#include "../../src/dsp/euclid.h"

static int failures = 0;
#define CHECK(c) do { if (!(c)) { failures++; fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #c); } } while (0)

static uint64_t bits(const char *s) { uint64_t p = 0; for (int i = 0; s[i]; i++) if (s[i] == 'x') p |= 1ull << i; return p; }

int main(void) {
    /* the same tables as tests/euclid.test.mjs */
    CHECK(euc_pattern(3, 8, 0) == bits("x..x..x."));
    CHECK(euc_pattern(5, 8, 0) == bits("x.xx.xx."));
    CHECK(euc_pattern(5, 16, 0) == bits("x..x..x..x..x..."));
    CHECK(euc_pattern(4, 16, 0) == bits("x...x...x...x..."));
    CHECK(euc_pattern(0, 8, 0) == 0);
    CHECK(euc_pattern(8, 8, 0) == 0xFF);
    CHECK(euc_pattern(3, 8, 1) == bits(".x..x..x"));         /* rotated right */
    CHECK(euc_pattern(3, 8, 9) == bits(".x..x..x"));
    CHECK(euc_pattern(1, 1, 0) == 1);
    CHECK(euc_pattern(64, 64, 0) == ~0ull);                /* 64 steps */
    CHECK(euc_pattern(1, 64, 63) == (1ull << 63));
    /* combine: both hit / only A / only B */
    CHECK(euc_combine(EUC_OR, 1, 1) == 3 && euc_combine(EUC_OR, 1, 0) == 1 && euc_combine(EUC_OR, 0, 1) == 2);
    CHECK(euc_combine(EUC_XOR, 1, 1) == 0 && euc_combine(EUC_XOR, 0, 1) == 2);
    CHECK(euc_combine(EUC_AND, 1, 1) == 3 && euc_combine(EUC_AND, 1, 0) == 0);
    CHECK(euc_combine(EUC_SUB, 1, 0) == 1 && euc_combine(EUC_SUB, 1, 1) == 0 && euc_combine(EUC_SUB, 0, 1) == 0);
    CHECK(euc_combine(EUC_A_FIRST, 1, 1) == 1 && euc_combine(EUC_A_FIRST, 0, 1) == 2);
    CHECK(euc_combine(EUC_B_FIRST, 1, 1) == 2 && euc_combine(EUC_B_FIRST, 1, 0) == 1);
    CHECK(euc_combine(EUC_OR, 0, 0) == 0);
    CHECK(euc_combine(EUC_ACC, 1, 1) == 1 && euc_combine(EUC_ACC, 0, 1) == 0 && euc_combine(EUC_ACC, 1, 0) == 1);
    if (failures) { fprintf(stderr, "%d failure(s)\n", failures); return 1; }
    printf("euclid tests: all passed\n");
    return 0;
}
