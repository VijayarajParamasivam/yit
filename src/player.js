// The queue and everything the AI can do with it. One Yit process owns the player; if
// several AI apps are open, the others pass requests to it, so there is only one queue.
import http from "node:http";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PlayError, audio, find, search } from "./engine.js";
import { Mpv } from "./mpv.js";
import * as store from "./store.js";
import * as tools from "./tools.js";
import { songUrl } from "./youtube.js";

const PIPE = store.pipe("api"), SESSION = join(store.HOME, "session.json");
const REPLY_WITHIN = 45000; // AI apps give up on slow tools at about a minute
const AHEAD = 2;            // songs prepared in advance
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const mpv = new Mpv();
let db = null, server = null, followerSeen = 0;
let queue = [], pos = -1, loop = "off", state = "stopped", gen = 0, problem = null, failures = [];
let entry = null, opened = null, loaded = null, time = 0, duration = 0, listened = 0, startedAt = 0, revived = false;
let starting = null; // resolves when the song being loaded makes sound or fails
const watchers = new Set();

function set(s) { state = s; for (const w of watchers) w(); saveSession(); }
function until(test, ms) {
  return new Promise((done) => {
    const finish = (v) => { clearTimeout(timer); watchers.delete(check); done(v); };
    const check = () => { if (test()) finish(true); };
    const timer = setTimeout(() => finish(false), ms);
    watchers.add(check); check();
  });
}

// ---------- what is playing ----------
const brief = (s) => ({ title: s.title, channel: s.channel, url: songUrl(s.id) });
const active = () => ["loading", "playing", "paused"].includes(state);

function status() {
  const s = queue[pos];
  return {
    state,
    ...(s && state !== "stopped" && { now_playing: { ...brief(s), position_seconds: Math.round(time), length_seconds: Math.round(duration || s.seconds || 0) } }),
    up_next: queue.slice(pos + 1).map((x) => x.title),
    volume: db.volume, loop,
    ...(tools.progress.active && { first_time_setup: `${tools.percent()}% downloaded. Requested music starts by itself when this finishes.` }),
    ...(problem && { problem }),
    ...(failures.length && { could_not_play: failures }),
  };
}

function logPlay(reason) {
  const s = queue[pos];
  if (s && startedAt) {
    db.plays.push({ id: s.id, title: s.title, channel: s.channel, asked: s.asked, at: startedAt, listened: Math.round(listened), duration: Math.round(duration), reason });
    store.save(db);
  }
  startedAt = 0; listened = 0;
}

// ---------- preparing audio ----------
const prepared = new Map(); // `${id}:${thorough}` -> { promise, until }
function getAudio(id, thorough) {
  const key = `${id}:${thorough}`, have = prepared.get(key);
  if (have && have.until > Date.now()) return have.promise;
  const item = { until: Date.now() + 120000, promise: audio(id, thorough) };
  item.promise.then((a) => { item.until = a.until; }, () => prepared.delete(key));
  prepared.set(key, item);
  if (prepared.size > 40) prepared.delete(prepared.keys().next().value);
  return item.promise;
}

let preparing = false;
async function prepareNext() {
  if (preparing) return;
  preparing = true;
  try {
    for (let i = 1; i <= AHEAD; i++) {
      const s = queue[pos + i];
      if (s) await getAudio(s.id, false).catch(() => {});
    }
  } finally { preparing = false; }
}

// ---------- playing ----------
mpv.on("event", (e) => {
  // Only believe times that belong to the song we asked for, never the one it replaced.
  if (e.event === "start-file") { opened = e.playlist_entry_id; loaded = null; }
  else if (e.event === "file-loaded") loaded = opened;
  else if (e.event === "property-change") {
    if (e.name === "duration" && e.data) duration = e.data;
    if (e.name === "pause" && !starting && active()) { if (state !== "loading") set(e.data ? "paused" : "playing"); }
    if (e.name === "time-pos" && typeof e.data === "number" && entry !== null && loaded === entry) {
      const d = e.data - time;
      if (state === "playing" && d > 0 && d < 5) listened += d;
      time = e.data;
      if (starting && e.data > starting.from + 0.15) starting.done(true);
    }
  } else if (e.event === "end-file" && e.playlist_entry_id === entry) {
    if (/audio output/i.test(e.file_error || "")) {
      problem = "No sound output: this computer has no speakers or headphones connected. Connect some, then resume.";
      if (starting) return starting.done("silent");
      gen++; logPlay("stopped"); return set("failed");
    }
    if (starting) return starting.done(false);
    const early = duration > 0 && !queue[pos]?.live && time < duration - 8;
    if (e.reason === "error" || (e.reason === "eof" && early)) revive();
    else if (e.reason === "eof") finished();
  }
});
mpv.on("gone", () => {
  starting?.done(false);
  if (active()) { logPlay("stopped"); problem = "The audio player closed unexpectedly. Play something to restart it."; set("stopped"); }
});

/** Hand one audio link to mpv. True once sound is really advancing. */
async function begin(song, a, from) {
  await mpv.start(db.volume);
  entry = null; loaded = null; time = from; duration = a.seconds; song.live = a.live;
  let timer;
  const heard = new Promise((done) => { starting = { from, done }; timer = setTimeout(() => done(false), 20000); });
  const mine = starting;
  try {
    await mpv.send({ name: "loadfile", url: a.url, flags: "replace", index: -1,
      options: { "force-media-title": song.title, start: String(from), pause: "no", ...(a.agent && { "user-agent": a.agent }) } },
    (d) => { entry = d.playlist_entry_id; });
    return await heard;
  } finally { clearTimeout(timer); if (starting === mine) starting = null; }
}

let songsRefused = 0; // in a row; one is a hiccup, two or more means yt-dlp needs fixing
/** Try hard to play one video: quick route, thorough route, then a newer yt-dlp. */
async function playVideo(song, mine, from) {
  let last = null;
  for (const step of ["quick", "thorough", "repaired"]) {
    if (step === "repaired" && (last?.kind !== "tool" || !await tools.repair(++songsRefused > 1))) break;
    if (mine !== gen) return false;
    const thorough = step !== "quick";
    try {
      if (step === "repaired") prepared.clear();
      const a = await getAudio(song.id, thorough);
      if (mine !== gen) return false;
      if (last && a.from > Date.now()) await sleep(Math.min(a.from - Date.now(), 6000)); // YouTube asked us to wait
      if (mine !== gen) return false;
      const heard = await begin(song, a, from);
      if (heard === "silent") throw new PlayError("player", problem);
      if (heard) { songsRefused = 0; return true; }
      if (mine !== gen) return false;
      last = new PlayError("tool", "YouTube refused the audio.");
    } catch (e) {
      last = e instanceof PlayError ? e : new PlayError("player", e.message);
      if (["network", "bot", "player"].includes(last.kind)) throw last;
    }
    prepared.delete(`${song.id}:${thorough}`);
    if (mine !== gen) return false;
  }
  throw last;
}

async function playAt(i, { reason = "skipped", from = 0 } = {}) {
  const mine = ++gen;
  starting?.done(false);
  if (reason) logPlay(reason);
  pos = i; problem = null; revived = from > 0; time = from; duration = 0;
  const song = queue[i];
  set("loading");
  try { await tools.ensure(); } catch (e) { if (mine === gen) { problem = e.message; set("failed"); } return; }
  for (;;) {
    try {
      const ok = await playVideo(song, mine, from);
      if (mine !== gen) return;
      if (ok) { startedAt ||= Date.now(); set("playing"); prepareNext(); return; }
    } catch (e) {
      if (mine !== gen) return;
      const backup = ["song", "tool"].includes(e.kind) && song.backups?.shift();
      if (backup) { Object.assign(song, backup); continue; }
      failures.push({ title: song.title, why: e.message });
      if (["network", "bot", "player"].includes(e.kind)) { problem = e.message; return set("failed"); }
      if (queue[i + 1]) return playAt(i + 1, { reason: null });
      problem = "None of the remaining songs could be played.";
      return set("failed");
    }
  }
}

function finished() {
  logPlay("ended");
  if (loop === "one") return playAt(pos, { reason: null });
  if (queue[pos + 1]) return playAt(pos + 1, { reason: null });
  if (loop === "all" && queue.length) return playAt(0, { reason: null });
  set("ended");
}

/** The stream dropped mid-song: fetch a fresh link once and carry on from the same place. */
function revive() {
  if (revived) { failures.push({ title: queue[pos].title, why: "The stream kept dropping." }); return finished(); }
  prepared.delete(`${queue[pos].id}:false`); prepared.delete(`${queue[pos].id}:true`);
  playAt(pos, { reason: null, from: Math.max(0.1, time) });
}

// ---------- what the AI can ask for ----------
const settled = (mine, ms) => until(() => gen < mine || !["loading"].includes(state), ms);

function lookUp(songs) {
  const found = new Array(songs.length), missing = [];
  let at = 0, first;
  const firstFound = new Promise((r) => { first = r; });
  const worker = async () => {
    while (at < songs.length) {
      const i = at++;
      try {
        const s = await find(songs[i]);
        if (s) { found[i] = { ...s, uid: randomUUID() }; if (i === 0) first(found[0]); } else missing.push({ song: songs[i], why: "no match" });
      } catch (e) { missing.push({ song: songs[i], why: e.message }); }
    }
  };
  const all = Promise.all(Array.from({ length: Math.min(6, songs.length) }, worker)).then(() => first(found.find(Boolean) || null));
  return { found, missing, all, firstFound };
}

let request = 0;
async function play({ songs, when = "now" }) {
  const began = Date.now(), mine = ++request;
  songs = songs.map((s) => s.trim()).filter(Boolean);
  if (!songs.length) throw new Error("Give at least one song.");
  if (tools.intact("mpv") || process.platform !== "win32") mpv.start(db.volume).catch(() => {}); // warm it up while searching
  const look = lookUp(songs), several = songs.length > 1, left = [];
  const keep = (s) => { if (several && store.isBlocked(db, s)) { left.push(s.title); return false; } return true; };
  const extras = () => ({ ...(look.missing.length && { not_found: look.missing }), ...(left.length && { left_out_disliked: left }) });

  if (when !== "now" && active()) {
    await look.all;
    const add = look.found.filter(Boolean).filter(keep);
    if (!add.length) throw new Error(look.missing[0] ? `Couldn't add anything: ${look.missing[0].why}` : "All of those are on the never-play list.");
    queue.splice(when === "next" ? pos + 1 : queue.length, 0, ...add);
    db.asked.push(...songs); store.save(db); saveSession(); prepareNext();
    return { added: add.map((s) => s.title), ...extras(), ...status() };
  }

  let head = await look.firstFound;
  if (head && !keep(head)) head = null;
  if (!head) { await look.all; left.length = 0; head = look.found.filter(Boolean).find(keep); }
  if (!head) throw new Error(look.missing[0] ? `Couldn't find it: ${look.missing[0].why}` : "All of those are on the never-play list.");
  if (mine !== request) return { note: "A newer request replaced this one.", ...status() };
  if (active()) logPlay("replaced"); else startedAt = 0;
  queue = [head]; failures = [];
  playAt(0, { reason: null });
  const g = gen;
  await look.all;
  if (mine === request && queue[0] === head) {
    left.length = 0;
    const seen = new Set([head.id]);
    queue.push(...look.found.filter((s) => s && s !== head && !seen.has(s.id) && seen.add(s.id) && keep(s)));
    saveSession();
    if (state === "playing") prepareNext();
    else if (state === "failed" && queue[1] && gen === g && !problem?.includes("internet")) playAt(1, { reason: null });
  }
  db.asked.push(...songs); store.save(db);
  await settled(g, Math.max(1000, REPLY_WITHIN - (Date.now() - began)));
  return { ...status(), ...extras() };
}

async function jump(i) { failures = []; playAt(i); const g = gen; await settled(g, REPLY_WITHIN); return status(); }

async function control({ action, value }) {
  if (action === "volume") {
    if (typeof value !== "number") throw new Error("volume needs a value from 0 to 100.");
    db.volume = Math.max(0, Math.min(100, Math.round(value))); store.save(db);
    if (mpv.socket) await mpv.send(["set_property", "volume", db.volume]);
    return status();
  }
  if (action === "stop") {
    gen++; request++; if (active()) logPlay("stopped");
    set("stopped"); await mpv.quit();
    queue = []; pos = -1; problem = null; failures = []; saveSession();
    return status();
  }
  if (!queue[pos]) throw new Error("Nothing is playing.");
  if (action.startsWith("loop_")) { loop = action.slice(5); saveSession(); return status(); }
  if (action === "clear_queue") { queue.length = pos + 1; saveSession(); return status(); }
  if (action === "next") {
    if (queue[pos + 1]) return jump(pos + 1);
    if (loop === "all") return jump(0);
    return { ...status(), note: "That was the last song in the queue." };
  }
  if (action === "previous") return queue[pos - 1] ? jump(pos - 1) : { ...status(), note: "This is the first song." };
  if (action === "restart" && !["playing", "paused"].includes(state)) return jump(pos);
  if (action === "resume" && ["ended", "failed", "stopped"].includes(state)) return jump(pos);
  if (state === "loading") await settled(gen, REPLY_WITHIN);
  if (!["playing", "paused"].includes(state)) return status();
  if (action === "pause" || action === "resume") {
    await mpv.send(["set_property", "pause", action === "pause"]);
    await until(() => state === (action === "pause" ? "paused" : "playing"), 3000);
  }
  if (action === "seek" || action === "restart") {
    const to = action === "restart" ? 0 : value;
    if (typeof to !== "number") throw new Error("seek needs a value in seconds.");
    await mpv.send(["seek", Math.max(0, to), "absolute"]);
    if (action === "restart") await mpv.send(["set_property", "pause", false]);
    await sleep(600);
  }
  return status();
}

async function rate({ rating, song, artist }) {
  if (rating.endsWith("block_artist")) {
    const name = artist?.trim();
    if (!name) throw new Error("Say which artist.");
    db.blockedArtists = db.blockedArtists.filter((a) => a.toLowerCase() !== name.toLowerCase());
    if (rating === "block_artist") db.blockedArtists.push(name);
    store.save(db);
    const now = queue[pos], hit = rating === "block_artist" && active() && now && store.isBlocked(db, now);
    if (rating === "block_artist") queue = queue.filter((s, i) => i <= pos || !store.isBlocked(db, s));
    saveSession();
    return { blocked_artists: db.blockedArtists, ...(hit && await skipCurrent()) };
  }
  const now = active() ? queue[pos] : null, s = song ? await find(song) : now;
  if (!s) throw new Error(song ? "Couldn't find that song." : "Nothing is playing. Say which song.");
  const item = { id: s.id, title: s.title, channel: s.channel, asked: s.asked };
  db.liked = db.liked.filter((x) => x.id !== s.id);
  db.disliked = db.disliked.filter((x) => x.id !== s.id);
  if (rating === "like") db.liked.push(item);
  if (rating === "dislike") { db.disliked.push(item); queue = queue.filter((x, i) => i <= pos || !store.isSameSong(x, s)); }
  store.save(db); saveSession();
  const done = { [{ like: "liked", dislike: "will_not_play_again", clear: "rating_cleared" }[rating]]: s.title };
  return rating === "dislike" && now?.id === s.id ? { ...done, ...await skipCurrent() } : done;
}
const skipCurrent = () => (queue[pos + 1] ? jump(pos + 1) : control({ action: "stop" }));

const actions = {
  play, control, rate,
  status: async () => status(),
  taste: async () => store.taste(db),
  search: async ({ query }) => ({ results: (await search(query, 6)).map((s) => ({ ...brief(s), length_seconds: s.seconds })) }),
};

// ---------- sharing one player between AI apps ----------
function saveSession() {
  try {
    if (!queue.length || state === "stopped") return rmSync(SESSION, { force: true });
    writeFileSync(`${SESSION}.tmp`, JSON.stringify({ queue, pos, loop, state, entry, startedAt, listened }));
    renameSync(`${SESSION}.tmp`, SESSION);
  } catch (e) { console.error("yit: could not save the session:", e.message); }
}

/** Pick up music that is still playing after another AI app closed. */
async function adopt() {
  let s;
  try { s = JSON.parse(readFileSync(SESSION, "utf8")); } catch { return; }
  try { await mpv.connect(); } catch { return rmSync(SESSION, { force: true }); }
  ({ queue, pos, loop, entry, startedAt, listened } = s);
  opened = loaded = entry;
  const idle = await mpv.send(["get_property", "idle-active"]).catch(() => true);
  if (idle) { if (s.state === "ended" || s.state === "failed") state = s.state; else playAt(pos, { reason: null }); return; }
  state = await mpv.send(["get_property", "pause"]).catch(() => false) ? "paused" : "playing";
  prepareNext();
}

async function onRequest(req, res) {
  const json = (o) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); };
  followerSeen = Date.now();
  if (req.url === "/ping") return json({});
  try {
    let text = "";
    for await (const c of req) text += c;
    const { name, args } = JSON.parse(text);
    if (!Object.hasOwn(actions, name)) throw new Error("Unknown action.");
    json({ ok: await actions[name](args) });
  } catch (e) { json({ error: e.message }); }
}

const listen = () => new Promise((done) => {
  const s = http.createServer(onRequest);
  s.requestTimeout = 0;
  s.once("error", () => done(null));
  s.listen(PIPE, () => done(s));
});

function ask(url, payload, ms) {
  return new Promise((ok, no) => {
    const r = http.request({ socketPath: PIPE, path: url, method: "POST", timeout: ms }, async (res) => {
      let t = ""; res.setEncoding("utf8");
      try { for await (const c of res) t += c; ok(JSON.parse(t)); } catch (e) { no(e); }
    });
    r.on("error", no); r.on("timeout", () => r.destroy(new Error("timed out")));
    r.end(JSON.stringify(payload));
  });
}

let owning = null;
function own() {
  if (server) return Promise.resolve(true);
  return (owning ||= (async () => {
    mkdirSync(store.HOME, { recursive: true });
    let s = await listen();
    if (!s && process.platform !== "win32" && !await ask("/ping", {}, 2000).catch(() => null)) { rmSync(PIPE, { force: true }); s = await listen(); }
    if (!s) return false;
    db = store.load();
    await adopt();
    server = s;
    tools.ensure().then(tools.dailyUpdate).catch((e) => console.error("yit:", e.message));
    return true;
  })().finally(() => { owning = null; }));
}

export async function start() {
  await own();
  setInterval(async () => { if (!server && !await ask("/ping", {}, 3000).catch(() => null)) own(); }, 2000).unref();
}

export async function call(name, args = {}) {
  for (let i = 0; ; i++) {
    if (await own()) return actions[name](args);
    try {
      const r = await ask("/call", { name, args }, 70000);
      if (r.error) throw Object.assign(new Error(r.error), { final: true });
      return r.ok;
    } catch (e) {
      if (e.final || i >= 3) throw e;
      await sleep(400); // the owner just closed; take over
    }
  }
}

/** This AI app is closing. Music stops, unless another open AI app is still using it. */
export async function leave() {
  if (!server) return;
  if (Date.now() - followerSeen < 6000) return saveSession();
  if (active()) logPlay("stopped");
  await mpv.quit();
  rmSync(SESSION, { force: true });
}
