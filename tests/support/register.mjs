/* Tests: Schwung's shared modules (on the Move at /data/UserData/schwung/shared/)
 * come from tests/support/shared/ (stand-ins that record what they're given). */
import { register } from "node:module";
register("./hooks.mjs", import.meta.url);
