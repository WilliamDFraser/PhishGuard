// Builds the extension into dist/. Load that folder in chrome://extensions with "Load unpacked".
//   node build.mjs           one-off build
//   node build.mjs --watch   rebuild on every change
import * as esbuild from "esbuild";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { drawIcon } from "./icon.mjs";

const watch = process.argv.includes("--watch");
const outdir = "dist";
// PhishGuard AI server address. Local development server by default; set PHISHGUARD_SERVER_URL for real builds.
const serverUrl = (process.env.PHISHGUARD_SERVER_URL || "http://127.0.0.1:8787").replace(/\/$/, "");

rmSync(outdir, { recursive: true, force: true });
mkdirSync(`${outdir}/icons`, { recursive: true });
cpSync("public", outdir, { recursive: true });
for (const size of [16, 32, 48, 128]) writeFileSync(`${outdir}/icons/${size}.png`, drawIcon(size));

// Let the extension talk to the PhishGuard AI server.
const manifest = JSON.parse(readFileSync(`${outdir}/manifest.json`, "utf8"));
manifest.host_permissions = [...new Set([...(manifest.host_permissions ?? []), `${new URL(serverUrl).origin}/*`])];
writeFileSync(`${outdir}/manifest.json`, JSON.stringify(manifest, null, 2) + "\n");

const options = {
  entryPoints: {
    content: "src/content/content.ts",
    popup: "src/popup/popup.ts",
    options: "src/options/options.ts",
    background: "src/background/background.ts",
    offscreen: "src/offscreen/offscreen.ts",
  },
  outdir,
  bundle: true,
  format: "iife",
  target: "chrome110",
  sourcemap: watch ? "inline" : false,
  minify: !watch,
  logLevel: "info",
  define: { __PHISHGUARD_SERVER__: JSON.stringify(serverUrl) },
};

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
  console.log("Watching for changes. After a rebuild, click the reload icon on chrome://extensions.");
} else {
  await esbuild.build(options);
}
