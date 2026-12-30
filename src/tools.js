// Yit's private copies of yt-dlp, mpv and Deno: download, verify, repair, update.
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { delimiter, join, relative } from "node:path";
import { promisify } from "node:util";
import { HOME } from "./store.js";

const run = promisify(execFile);
const WINDOWS = process.platform === "win32";
const DIR = join(HOME, "tools"), STATE = join(HOME, "tools.json");
const gh = (repo, tag, file) => `https://github.com/${repo}/releases/download/${tag}/${file}`;

// Known-good versions with fixed checksums. mpv and Deno stay on these; yt-dlp moves ahead by itself.
const PINNED = {
  // The smaller msvc build of mpv needs the Visual C++ runtime, which a fresh Windows doesn't have.
  mpv: { version: "0.42.0-mingw", exe: "mpv.exe", size: 65699428, url: gh("mpv-player/mpv", "v0.42.0", "mpv-v0.42.0-x86_64-w64-mingw32-full.zip"),
    sha256: "c7d4ff6a67dd33659f71d81efa56335fea2213c7522fd67235f3abf0d9ea1dbd" },
  deno: { version: "2.9.10", exe: "deno.exe", size: 44231544, url: gh("denoland/deno", "v2.9.10", "deno-x86_64-pc-windows-msvc.zip"),
    sha256: "a450f28de01bcad49005eb4a1963883e871c19a0a1f642292882e5d079f3482d" },
  "yt-dlp": { version: "2026.12.12", exe: "yt-dlp.exe", size: 23971608, url: gh("yt-dlp/yt-dlp", "2026.12.12", "yt-dlp_win.zip"),
    sha256: "838224680e56894d2873fad6441c29a6f52641d96f7ecfd03dd3c799be53a9d7" },
};

const readState = () => { try { return JSON.parse(readFileSync(STATE, "utf8")); } catch { return {}; } };
const writeState = (s) => { mkdirSync(HOME, { recursive: true }); writeFileSync(`${STATE}.tmp`, JSON.stringify(s)); renameSync(`${STATE}.tmp`, STATE); };
const spec = (name) => (name === "yt-dlp" && readState().ytdlp) || PINNED[name];
const folder = (name, s = spec(name)) => join(DIR, `${name}-${s.version}`);

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
}

/** Every file we unpacked is still there and complete (cleaners and antivirus do remove things). */
export function intact(name, s = spec(name)) {
  const dir = folder(name, s);
  try {
    return JSON.parse(readFileSync(join(dir, "yit-files.json"), "utf8")).every(([f, size]) => statSync(join(dir, f)).size === size);
  } catch { return false; }
}

function onPath(exe) {
  const hit = (process.env.PATH || "").split(delimiter).concat("/opt/homebrew/bin", "/usr/local/bin").map((d) => join(d, exe)).find((p) => existsSync(p));
  if (!hit) throw new Error(`Yit needs ${exe} on this system. Install yt-dlp, deno and mpv (for example with Homebrew).`);
  return hit;
}
export const path = (name) => (WINDOWS ? join(folder(name), spec(name).exe) : onPath(name));
export const version = () => (WINDOWS ? spec("yt-dlp").version : "system");

export const progress = { active: false, done: 0, total: 0, error: null };
export const percent = () => (progress.total ? Math.min(99, Math.floor((progress.done / progress.total) * 100)) : 0);

async function rename(from, to) {
  for (let i = 0; ; i++) {
    try { return renameSync(from, to); } catch (e) { // antivirus may briefly hold new files
      if (i >= 20) throw e;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}

/** Remove our earlier copies of a tool. One that is running can't be renamed, so it stays whole. */
function dropOld(name, s) {
  for (const d of readdirSync(DIR)) {
    if (!d.startsWith(`${name}-`) || join(DIR, d) === folder(name, s)) continue;
    const gone = join(DIR, `${randomUUID().slice(0, 8)}.old`);
    try { renameSync(join(DIR, d), gone); rmSync(gone, { recursive: true, force: true }); } catch { /* in use */ }
  }
}

async function install(name, s) {
  mkdirSync(DIR, { recursive: true });
  const id = randomUUID().slice(0, 8), zip = join(DIR, `${id}.zip`), tmp = join(DIR, `${id}.new`);
  try {
    const res = await fetch(s.url, { signal: AbortSignal.timeout(15 * 60000) });
    if (!res.ok) throw new Error(`download of ${name} failed (HTTP ${res.status})`);
    const hash = createHash("sha256"), out = createWriteStream(zip);
    for await (const chunk of res.body) {
      hash.update(chunk); progress.done += chunk.length;
      if (!out.write(chunk)) await new Promise((r) => out.once("drain", r));
    }
    await new Promise((ok, no) => { out.on("error", no); out.end(ok); });
    if (hash.digest("hex") !== s.sha256) throw new Error(`${name} did not match its checksum, so it was not installed`);
    mkdirSync(tmp);
    await run(join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe"), ["-xmf", zip, "-C", tmp], { windowsHide: true });
    if (!existsSync(join(tmp, s.exe))) throw new Error(`${name} was missing from its download`);
    writeFileSync(join(tmp, "yit-files.json"), JSON.stringify(files(tmp).map((f) => [relative(tmp, f), statSync(f).size])));
    rmSync(folder(name, s), { recursive: true, force: true });
    await rename(tmp, folder(name, s));
    if (name !== "yt-dlp") dropOld(name, s); // yt-dlp has its own, after the switch is saved
  } finally {
    rmSync(zip, { force: true }); rmSync(tmp, { recursive: true, force: true });
  }
}

let ensuring = null;
/** Make sure all three tools are present; downloads whatever is missing. */
export function ensure() {
  if (!WINDOWS) { Object.keys(PINNED).forEach(onPath); return Promise.resolve(); }
  return (ensuring ||= (async () => {
    const missing = Object.keys(PINNED).filter((n) => !intact(n));
    if (!missing.length) return;
    Object.assign(progress, { active: true, done: 0, total: missing.reduce((a, n) => a + (spec(n).size || 0), 0), error: null });
    try { await Promise.all(missing.map((n) => install(n, spec(n)))); }
    catch (e) { progress.error = e.message; throw new Error(`Setting up Yit failed: ${e.cause?.code || e.message}. Check the internet connection and try again.`); }
    finally { progress.active = false; }
  })().finally(() => { ensuring = null; }));
}

async function latest(repo) {
  const r = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers: { "User-Agent": "yit-mcp" }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`GitHub returned HTTP ${r.status}`);
  const d = await r.json(), a = d.assets.find((x) => x.name === "yt-dlp_win.zip");
  if (!a?.digest?.startsWith("sha256:")) throw new Error("no verified yt-dlp build");
  return { version: d.tag_name, exe: "yt-dlp.exe", size: a.size, url: a.browser_download_url, sha256: a.digest.slice(7) };
}

export const newer = (a, b) => {
  const x = a.split(".").map(Number), y = b.split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
};

let updating = null;
const lastRepair = { stable: 0, nightly: 0 };
/** Move to a newer yt-dlp. nightly=true may also use the nightly build, where YouTube fixes land first. */
function update(nightly) {
  return (updating ||= (async () => {
    const now = spec("yt-dlp");
    let next = await latest("yt-dlp/yt-dlp");
    if (!newer(next.version, now.version) && nightly) next = await latest("yt-dlp/yt-dlp-nightly-builds");
    if (!newer(next.version, now.version)) return false;
    await install("yt-dlp", next);
    const state = readState();
    writeState({ ...state, ytdlp: next });
    console.error(`yit: yt-dlp ${now.version} -> ${next.version}`);
    try { // drop our older copies; one still in use is left for next time
      for (const d of readdirSync(DIR)) if (d.startsWith("yt-dlp-") && d !== `yt-dlp-${next.version}`) rmSync(join(DIR, d), { recursive: true, force: true });
    } catch { /* in use */ }
    return true;
  })().finally(() => { updating = null; }));
}

/** Called when songs stop playing. True if there is now a newer yt-dlp worth retrying with. */
export async function repair(nightly) {
  if (!WINDOWS) return false;
  if (!intact("yt-dlp") || !intact("deno")) { await ensure(); return true; }
  const kind = nightly ? "nightly" : "stable";
  if (Date.now() - lastRepair[kind] < 10 * 60000) return false;
  lastRepair[kind] = Date.now();
  try { return await update(nightly); } catch (e) { console.error("yit: update failed:", e.message); return false; }
}

export async function dailyUpdate() {
  const s = readState();
  if (!WINDOWS || Date.now() - (s.checked || 0) < 86400000) return;
  try { await update(false); writeState({ ...readState(), checked: Date.now() }); } catch (e) { console.error("yit: update check failed:", e.message); }
}
