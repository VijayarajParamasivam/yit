// Lets the unit tests import the .lua file as text, like the build does.
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
registerHooks({ load: (url, ctx, next) => (url.endsWith(".lua") ? { format: "module", shortCircuit: true, source: `export default ${JSON.stringify(readFileSync(new URL(url), "utf8"))}` } : next(url, ctx)) });
