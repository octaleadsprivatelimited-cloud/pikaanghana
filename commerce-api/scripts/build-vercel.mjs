import { build } from "esbuild";
import { fileURLToPath } from "node:url";

await build({
  absWorkingDir: fileURLToPath(new URL("../", import.meta.url)),
  entryPoints: ["src/app.ts"],
  outfile: "dist/vercel.cjs",
  bundle: true,
  platform: "node",
  target: "node24",
  format: "cjs",
  packages: "external",
  footer: { js: "module.exports = module.exports.default;" },
});
console.log("Built the Vercel commerce API as an explicit CommonJS module.");
