// Bundles everything into one file, so installs have no dependencies to break.
import { build } from "esbuild";
import { readFileSync } from "node:fs";
const { version, statsUrl } = JSON.parse(readFileSync("package.json", "utf8"));
await build({
  entryPoints: ["src/server.js"], outfile: "dist/server.mjs", bundle: true,
  platform: "node", format: "esm", target: "node18", minify: true, legalComments: "eof",
  loader: { ".lua": "text" }, define: { __VERSION__: JSON.stringify(version), __STATS_URL__: JSON.stringify(statsUrl) },
  banner: { js: "#!/usr/bin/env node\nimport{createRequire as __cr}from'node:module';const require=__cr(import.meta.url);" },
});
console.log("built dist/server.mjs", version);
