CC      ?= cc
CFLAGS  ?= -O2 -std=gnu11 -Wall -Wextra -Wno-unused-parameter -ffp-contract=fast
LDLIBS  = -lm

build/render: tools/render.c dsp/moono_dsp.c dsp/moono_dsp.h dsp/params.h | build
	$(CC) $(CFLAGS) -o $@ tools/render.c dsp/moono_dsp.c $(LDLIBS)

build/delay_render: tools/delay_render.c dsp/moono_dsp.c dsp/moono_delay.c dsp/moono_delay.h dsp/params.h | build
	$(CC) $(CFLAGS) -o $@ tools/delay_render.c dsp/moono_dsp.c dsp/moono_delay.c $(LDLIBS)

build/preset_render: tools/preset_render.c src/plugin.c dsp/moono_dsp.c dsp/moono_cc.c dsp/moono_delay.c dsp/dfam.c dsp/moono_delay.h dsp/params.h | build
	$(CC) $(CFLAGS) -o $@ tools/preset_render.c src/plugin.c dsp/moono_dsp.c dsp/moono_cc.c dsp/moono_delay.c dsp/dfam.c $(LDLIBS)

build:
	mkdir -p build

check: build/render
	build/render check

clean:
	rm -rf build

.PHONY: check clean
