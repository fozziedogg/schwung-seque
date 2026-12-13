/*
 * The Move's surface as seque uses it: button / knob / pad numbers (MIDI CC
 * and note) and the LED colours (palette indexes; single-colour buttons take a
 * brightness). Plain constants, shared by ui.js and its modules.
 */

export const C_OFF = 0, C_WHITE = 120, C_LIGHTGREY = 118, C_DARKGREY = 124;
export const C_GREEN = 11, C_GREEN_DIM = 85;                     /* Play (RGB) */
export const C_RED = 1;                                          /* Record (RGB): off / flashing / red */
/* Performance mode's own colour: palette 24 (#852178, purple-magenta), used by no track. */
export const C_PERFORMANCE = 24, C_PERFORMANCE_DIM = 111;
/* Colours (user, 2026-11-28): a track's colour means that track (Session,
 * its notes and roots, filled steps, knobs 1-4); every other job uses a colour
 * no track has (TRACK_COLORS), plus white = playing / held, greys = scale /
 * rests. Beat repeat: Orange Red. */
export const C_REPEAT = 2, C_REPEAT_DIM = 63 + 2 * 2;
/* Drum's right 4x4: velocity levels Azure Blue (the drum's level lit), rolls
 * as beat repeat (Orange Red), triplets Bright Orange. */
export const C_VELPAD = 16, C_VELPAD_DIM = 95, C_ROLL_T_DIM = 69;
/* LFO destinations: one colour per kind, from ones no track uses: dynamics (VELO, LEN), pitch (TUNE). */
export const C_LFO = 20, C_LFO_DIM = 63 + 2 * 20;   /* the LFO's own colour (pads 5-6, knobs 5-6), no track's */
/* Something else has the knobs (user 2026-12-13): CC mode (the knob rings), Move's own editor and
 * Moono's screen (Sample flashes it in all three). Pale Cyan: the one pastel, so it's nothing else. */
export const C_TAKEOVER = 46;
/*
 * The whole map (palette index: job). Tracks: 1 3 5 8 9 11 13 14 15 16 17 19 22 23 25 26 (TRACK_COLORS).
 * Modes (MODE_KNOB_HUE, knobs 5-8 and their pads): Notes the track's, Chords 7 Vivid Yellow (and FOLLOW),
 * Arp 21 Hot Magenta, Euclid 18 Blue-Violet (voice A; B 4 Muted Orange), Gen 10 Dull Green,
 * Poly 12 Teal Green, Drum 6 Ochre. Jobs: Performance 24 Rose, beat repeat 2 Orange Red, Drum velocity
 * 16 Azure Blue, LFO 20 Electric Violet, takeover 46 Pale Cyan. White = playing / held, greys = scale /
 * rests / off. Play 11 green and Record 1 red are the transport's own.
 */
/* Single-colour button LEDs take a brightness, not a palette colour. */
export const W_OFF = 0, W_MED = 0x40, W_BRIGHT = 0x7c;
export const CC_CAPTURE = 52, CC_UNDO = 56, CC_LOOP = 58, CC_COPY = 60, CC_LEFT = 62, CC_RIGHT = 63;
export const CC_REC = 86, CC_SAMPLE = 118;

export const CC_JOG_CLICK = 3, CC_JOG = 14;
export const CC_SHIFT = 49, CC_SESSION = 50, CC_BACK = 51, CC_DOWN = 54, CC_UP = 55;
export const CC_PLAY = 85, CC_MUTE = 88, CC_DELETE = 119;
export const CC_KNOB1 = 71, CC_VOLUME = 79;
export const STEP_FIRST = 16, PAD_FIRST = 68;
