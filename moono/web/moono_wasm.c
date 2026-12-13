/* WebAssembly bridge: the same engine the Move runs, exported for the browser test page.
 * One static instance; no allocation. Built by tools/gui.sh with zig cc. */
#include "../dsp/moono_dsp.h"

#define EXPORT(name) __attribute__((export_name(name)))

static moono_t M;
static float OUT[1024];

EXPORT("init")       void  w_init(float sr)            { moono_init(&M, sr, 12345u); }
EXPORT("set")        void  w_set(int id, float v)      { moono_set(&M, id, v); }
EXPORT("get")        float w_get(int id)               { return moono_get(&M, id); }
EXPORT("note_on")    void  w_note_on(int n, int v)     { moono_note_on(&M, n, v); }
EXPORT("note_off")   void  w_note_off(int n)           { moono_note_off(&M, n); }
EXPORT("all_off")    void  w_all_off(void)             { moono_all_notes_off(&M); }
EXPORT("bend")       void  w_bend(float semis)         { moono_bend(&M, semis); }
EXPORT("press")      void  w_press(float v)            { moono_pressure(&M, v); }
EXPORT("wheel")      void  w_wheel(float v)            { moono_modwheel(&M, v); }

EXPORT("render") float *w_render(int n) {
    if (n > 1024) n = 1024;
    moono_render(&M, OUT, n);
    return OUT;
}

EXPORT("param_count") int         w_param_count(void)  { return MP_COUNT; }
EXPORT("param_key")   const char *w_param_key(int i)   { return MOONO_PARAM_INFO[i].key; }
EXPORT("param_name")  const char *w_param_name(int i)  { return MOONO_PARAM_INFO[i].name; }
EXPORT("param_opts")  const char *w_param_opts(int i)  { return MOONO_PARAM_INFO[i].opts ? MOONO_PARAM_INFO[i].opts : ""; }
EXPORT("param_def")   float       w_param_def(int i)   { return MOONO_PARAM_INFO[i].def; }
