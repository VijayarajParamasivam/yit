// Lets the unit tests import the .lua file as text, like the build does.
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
registerHooks({ load: (url, ctx, next) => (url.endsWith(".lua") ? { format: "module", shortCircuit: true, source: `export default ${JSON.stringify(readFileSync(new URL(url), "utf8"))}` } : next(url, ctx)) });
Object.assign(globalThis, { __VERSION__: JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version, __STATS_URL__: "" }); // the build fills these in
