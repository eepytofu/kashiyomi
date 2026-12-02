import * as esbuild from "esbuild";

const watch = process.argv.includes("--watch");

/** @type {import("esbuild").BuildOptions} */
const options = {
  entryPoints: ["src/main.ts"],
  bundle: true,
  format: "iife",
  // NCM's embedded browser is CEF 91 (Chromium 91.0.4472); do not raise without
  // re-checking the running host.
  target: ["chrome91"],
  outfile: "dist/main.js",
  logLevel: "info",
  charset: "utf8",
  minifyWhitespace: true,
  minifySyntax: true,
  // The host reads the exported complete dictionary only for lyrics.
  external: ["@pinyin-pro/data/complete"],
};

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
} else {
  await esbuild.build(options);
}
