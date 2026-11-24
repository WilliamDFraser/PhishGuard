// Exports the PhishGuard logo as large PNGs into ../assets/.
//   node logo.mjs            -> 512, 1024 and 2048 px
import { mkdirSync, writeFileSync } from "node:fs";
import { drawIcon } from "./icon.mjs";

mkdirSync("../assets", { recursive: true });
for (const size of [512, 1024, 2048]) {
  writeFileSync(`../assets/phishguard-logo-${size}.png`, drawIcon(size));
  console.log(`wrote assets/phishguard-logo-${size}.png`);
}
