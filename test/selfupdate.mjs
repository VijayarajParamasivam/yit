// The Claude Desktop install updates itself, against a pretend npm: node test/selfupdate.mjs <empty folder> [which check, 0-4]. No music, no internet.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import http from "node:http";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { connect, wait } from "./client.mjs";
const root = resolve(process.argv[2]); let bad = 0;
const ok = (n, p, i) => { if (!p) bad++; console.log(p ? "PASS" : "FAIL", n, p ? "" : JSON.stringify(i)?.slice(0, 500)); };
const SERVER = process.env.YIT_SERVER || fileURLToPath(new URL("../dist/server.mjs", import.meta.url));
const { version } = JSON.parse(readFileSync("package.json", "utf8")), code = readFileSync(SERVER, "utf8");
const asVersion = (v) => code.replaceAll(`"${version}"`, `"${v}"`);

let latest = null, asked = 0; // what the pretend npm offers
const npm = http.createServer((req, res) => {
  if (req.url === "/yit-mcp/latest") { asked++; return latest ? res.end(JSON.stringify(latest.info)) : (res.statusCode = 503, res.end()); }
  res.end(latest.data);
});
await new Promise((r) => npm.listen(0, "127.0.0.1", r));
const URL_ = `http://127.0.0.1:${npm.address().port}`;
function offer(v, text, { sum, node = ">=18", from = URL_ } = {}) {
  const dir = join(root, `make-${v}`); mkdirSync(join(dir, "package", "dist"), { recursive: true });
  writeFileSync(join(dir, "package", "dist", "server.mjs"), text); writeFileSync(join(dir, "package", "package.json"), "{}");
  execFileSync("C:\\Windows\\System32\\tar.exe", ["-czf", "p.tgz", "package"], { cwd: dir });
  const data = readFileSync(join(dir, "p.tgz"));
  latest = { data, info: { version: v, engines: { node }, dist: { tarball: `${from}/p.tgz`, integrity: `sha512-${sum || createHash("sha512").update(data).digest("base64")}` } } };
}
let homes = 0;
const pinned = [...readFileSync("src/tools.js", "utf8").matchAll(/^  "?(mpv|deno|yt-dlp)"?: \{ version: "([^"]+)"/gm)];
function newHome() { // with stand-ins for the audio tools, so nothing big is downloaded
  const h = join(root, `home${++homes}`);
  for (const [, name, v] of pinned) { mkdirSync(join(h, "tools", `${name}-${v}`), { recursive: true }); writeFileSync(join(h, "tools", `${name}-${v}`, "yit-files.json"), "[]"); }
  writeFileSync(join(h, "tools.json"), JSON.stringify({ checked: Date.now() }));
  return h;
}
const have = (h) => { try { return readdirSync(join(h, "app")); } catch { return []; } };
async function open(home, env = {}) { // returns the version that answered
  const y = await connect(home, { YIT_FROM: "mcpb", YIT_UPDATE_URL: URL_, ...env });
  await wait(1800); const s = await y.call("status"); await y.close();
  return { v: y.client.getServerVersion().version, s, log: y.log() };
}
const due = (h) => writeFileSync(join(h, "app.json"), JSON.stringify({ ...JSON.parse(readFileSync(join(h, "app.json"), "utf8")), next: 0 }));

const checks = [
  async () => {
    const h = newHome(); offer("90.0.0", asVersion("90.0.0"));
    let r = await open(h); ok("downloads quietly and keeps running the old one", r.v === version && have(h).join() === "90.0.0" && /90\.0\.0/.test(r.s.update_ready), { r, have: have(h) });
    const n = asked; r = await open(h); ok("runs the new one at the next start", r.v === "90.0.0" && r.s.yit_version === "90.0.0" && !r.s.update_ready, r);
    ok("asks npm once a day", asked === n, { asked, n });
    offer("91.0.0", asVersion("91.0.0")); due(h); await open(h); r = await open(h);
    ok("an updated Yit updates again, keeping the last one as a spare", r.v === "91.0.0" && have(h).join() === "90.0.0,91.0.0", { r, have: have(h) });
    offer("91.5.0", "broken {"); due(h); await open(h); r = await open(h);
    ok("older spares are cleared, and a broken update falls back", r.v === version && have(h).join() === "91.0.0,91.5.0", { r, have: have(h) });
    r = await open(h); ok("then the spare runs again", r.v === "91.0.0", r);
  },
  async () => {
    const h = newHome(); offer("92.0.0", asVersion("92.0.0"), { sum: createHash("sha512").update("x").digest("base64") });
    let r = await open(h); ok("refuses a changed download", !have(h).length && /checksum/.test(r.log), { have: have(h), log: r.log });
    offer("92.0.0", asVersion("92.0.0"), { from: "http://localhost:1" }); due(h); r = await open(h); ok("refuses a download from elsewhere", !have(h).length, r.log);
    offer("92.0.0", asVersion("92.0.0"), { node: ">=99" }); due(h); r = await open(h); ok("skips one that needs a newer Node", !have(h).length && /Node/.test(r.log), r.log);
    offer("1.0.0", asVersion("1.0.0")); due(h); r = await open(h); ok("never goes back to an older version", !have(h).length, r.log);
    latest = null; due(h); r = await open(h); ok("npm being down changes nothing", r.v === version && !r.s.problem, r);
  },
  async () => {
    const h = newHome(); offer("93.0.0", "this is not a program {"); await open(h);
    let r = await open(h); ok("a version that can't load falls back at once", r.v === version, r);
    due(h); r = await open(h); ok("and isn't tried again", r.v === version && !r.log.includes("doesn't start"), r);
    offer("94.0.0", asVersion("94.0.0")); due(h); await open(h); r = await open(h); ok("a fixed version still arrives", r.v === "94.0.0", r);
  },
  async () => {
    const h = newHome(); offer("95.0.0", "process.exit(1)"); await open(h);
    let fails = 0, r; for (let i = 0; i < 5; i++) { try { r = await open(h); break; } catch { fails++; } }
    ok("one that crashes is dropped after three starts", fails === 3 && r?.v === version, { fails, r });
  },
  async () => {
    const h = newHome(); offer("96.0.0", asVersion("96.0.0"));
    let r = await open(h, { YIT_FROM: "" }); ok("copies not from yit.mcpb don't update themselves", !have(h).length && r.v === version, have(h));
    r = await open(h, { YIT_UPDATE: "off" }); ok("the computer's setting turns it off", !have(h).length && r.s.auto_update === "off", r);
    const y = await connect(h, { YIT_FROM: "mcpb", YIT_UPDATE_URL: "http://127.0.0.1:1" });
    r = await y.call("control", { action: "updates_off" }); await y.close(); ok("asking turns it off", r.auto_update === "off", r);
    r = await open(h); ok("and it stays off", !have(h).length && r.s.auto_update === "off", r);
    const z = await connect(h, { YIT_FROM: "mcpb", YIT_UPDATE_URL: URL_, YIT_UPDATE_EVERY: "1" });
    r = await z.call("control", { action: "updates_on" }); await wait(3500); await z.close(); ok("and on again, without a restart", r.auto_update === "on" && have(h).join() === "96.0.0", { r, have: have(h) });
  },
];
for (const c of process.argv[3] ? [checks[process.argv[3]]] : checks) await c();
npm.close(); console.log(bad ? `${bad} FAILED` : "all self-update checks pass"); process.exit(bad ? 1 : 0);
