// Keeps the Claude Desktop install up to date, since Claude doesn't update a file people installed themselves.
// Once a day it asks npm for the newest Yit, checks the download and keeps it in .yit/app. main.js runs it at
// the next start. Installs through npx get the newest version from npm itself, so they don't use this.
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { HOME } from "./store.js";
import { newer } from "./tools.js";

const REGISTRY = process.env.YIT_UPDATE_URL || "https://registry.npmjs.org";
const DAY = 86400000, HOUR = 3600000, MOST = 20e6;
const TRIES = 3; // starts without an answer before a version counts as broken
const APP = join(HOME, "app"), FILE = join(HOME, "app.json");
const VERSION = __VERSION__;
const number = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;

const read = () => { try { return JSON.parse(readFileSync(FILE, "utf8")) || {}; } catch { return {}; } };
function write(change) {
  mkdirSync(HOME, { recursive: true });
  const tmp = `${FILE}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ ...read(), ...change }));
  renameSync(tmp, FILE);
}
const setTries = (v, n) => write({ tries: { [v]: n } }); // only the newest matters
const broken = (v, s = read()) => (s.tries?.[v] || 0) >= TRIES;
const entry = (v) => join(APP, v, "dist", "server.mjs");
const here = process.env.YIT_FROM === "mcpb" && process.platform === "win32";
const forcedOff = /^(off|0|no|false)$/i.test(process.env.YIT_UPDATE || "");

/** The newest downloaded version that is newer than this one and not known to be broken. */
function best() {
  let found = null;
  try {
    for (const v of readdirSync(APP)) if (number.test(v) && newer(v, found || VERSION) && existsSync(entry(v)) && !broken(v)) found = v;
  } catch { /* nothing downloaded yet */ }
  return found;
}

/** Start a newer downloaded Yit in this process. False if there is none, or it doesn't load. */
export async function launch() {
  if (!here || globalThis[Symbol.for("yit.launched")]) return false;
  globalThis[Symbol.for("yit.launched")] = true;
  const v = best();
  if (!v) return false;
  const out = process.stdout.write;
  try {
    setTries(v, (read().tries?.[v] || 0) + 1);
    // Its first answer to the AI app proves it works. Watched from here, so a broken version can't get this wrong.
    process.stdout.write = function (...args) {
      process.stdout.write = out;
      try { setTries(v, 0); } catch { /* counted again next time */ }
      return out.apply(this, args);
    };
    await import(pathToFileURL(entry(v)).href);
    return true;
  } catch (e) {
    process.stdout.write = out; // or our own answer would count as its answer
    console.error(`yit: ${v} doesn't start, using ${VERSION}:`, e.message);
    try { setTries(v, TRIES); } catch { /* tried again next time */ }
    return false;
  }
}

async function download() {
  const r = await fetch(`${REGISTRY}/yit-mcp/latest`, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`npm returned HTTP ${r.status}`);
  const { version, engines, dist } = await r.json();
  if (!number.test(version)) throw new Error("npm gave an unexpected version");
  if (!newer(version, VERSION) || broken(version) || existsSync(entry(version))) return;
  const node = /^>=\s*(\d+)/.exec(engines?.node || "");
  if (!node || Number(process.versions.node.split(".")[0]) < Number(node[1])) throw new Error(`${version} needs a newer Node.js`);
  const [, sum] = /^sha512-([\w+/]{86}==)$/.exec(dist?.integrity || "") || [];
  if (!sum || !String(dist.tarball).startsWith(`${REGISTRY}/`)) throw new Error("npm gave no download that can be checked");
  const file = await fetch(dist.tarball, { signal: AbortSignal.timeout(120000) });
  if (!file.ok || Number(file.headers.get("content-length")) > MOST) throw new Error(`the download failed (HTTP ${file.status})`);
  const data = Buffer.from(await file.arrayBuffer());
  if (createHash("sha512").update(data).digest("base64") !== sum) throw new Error("the download did not match its checksum, so it was not used");
  const id = randomUUID().slice(0, 8), tgz = join(APP, `${id}.tgz`), tmp = join(APP, `${id}.new`);
  try {
    mkdirSync(tmp, { recursive: true });
    writeFileSync(tgz, data);
    await promisify(execFile)(join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe"), ["-xzf", tgz, "-C", tmp], { windowsHide: true });
    if (!existsSync(join(tmp, "package", "dist", "server.mjs"))) throw new Error("the download was incomplete");
    rmSync(join(APP, version), { recursive: true, force: true });
    for (let i = 0; ; i++) {
      try { renameSync(join(tmp, "package"), join(APP, version)); break; } catch (e) { // antivirus may briefly hold new files
        if (i >= 20) throw e;
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    console.error(`yit: ${version} is ready for the next start`);
  } finally { rmSync(tgz, { force: true }); rmSync(tmp, { recursive: true, force: true }); }
  // The one running now stays as a spare until the next update.
  for (const v of readdirSync(APP)) if (number.test(v) && v !== VERSION && v !== version) rmSync(join(APP, v), { recursive: true, force: true });
}

let checking = false;
async function check() {
  const s = read();
  if (checking || forcedOff || s.off || Date.now() < (s.next || 0)) return;
  checking = true;
  try {
    write({ next: Date.now() + HOUR }); // claims it, so other open AI apps don't download too, and retries in an hour
    await download();
    write({ next: Date.now() + DAY });
  } catch (e) { console.error("yit: could not check for a new version:", e.message); }
  finally { checking = false; }
}
/** Look now and then for as long as the AI app is open. It can stay open for days. */
export function watch() {
  if (!here) return;
  check();
  setInterval(check, Number(process.env.YIT_UPDATE_EVERY || 600) * 1000).unref();
}

export function turn(on) {
  write({ off: !on, ...(on && { next: 0 }) });
  return { auto_update: on && !forcedOff ? "on" : "off", ...(on && forcedOff && { note: "This computer's settings (YIT_UPDATE) keep it off." }) };
}
export function setting() {
  const v = here && best();
  return { yit_version: VERSION, ...((read().off || forcedOff) && { auto_update: "off" }),
    ...(v && { update_ready: `Yit ${v} starts the next time this AI app is fully quit and opened again.` }) };
}
