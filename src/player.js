// The queue and everything the AI can do with it. One Yit process owns the player; if
// several AI apps are open, the others pass requests to it, so there is only one queue.
import http from "node:http";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PlayError, audio, find, playlist as fromPlaylists, search } from "./engine.js";
import { Mpv } from "./mpv.js";
import * as stats from "./stats.js";
import * as store from "./store.js";
import * as tools from "./tools.js";
import * as update from "./update.js";
import { playlistRequest, songUrl, videoId } from "./youtube.js";

const VERSION = __VERSION__;
const PIPE = store.pipe("api"), SESSION = join(store.HOME, "session.json");
const REPLY_WITHIN = 45000; // AI apps give up on slow tools at about a minute
const AHEAD = 2;            // songs prepared in advance
const LONG = 12, FIRST = 6; // a longer list has only its first few songs looked up at once, the rest shortly before they play
const SHOWN = 20;           // titles of the queue shown to the AI
const REPLAY_AFTER = 3;     // seconds in, the previous button replays the song instead of going back (as YouTube Music does)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const mpv = new Mpv();
let db = null, server = null, followerSeen = 0;
let queue = [], pos = -1, loop = "off", state = "stopped", gen = 0, problem = null, failures = [];
let entry = null, opened = null, loaded = null, time = 0, duration = 0, listened = 0, startedAt = 0, revived = false;
let looped = null;   // uid of the song loop_one was asked for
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
const brief = (s) => ({ title: s.title, channel: s.channel, ...(s.id && { url: songUrl(s.id) }) });
const active = () => ["loading", "playing", "paused"].includes(state);

function status() {
  const s = queue[pos];
  return {
    state,
    ...(s && state !== "stopped" && { now_playing: { ...brief(s), position_seconds: Math.round(time), length_seconds: Math.round(duration || s.seconds || 0) } }),
    up_next: queue.slice(pos + 1, pos + 1 + SHOWN).map((x) => x.title),
    ...(queue.length - pos - 1 > SHOWN && { up_next_total: queue.length - pos - 1 }),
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
    stats.add(listened);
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

/** A song of a long list, known only by name until shortly before it plays. */
function later(asked, once) {
  const id = videoId(asked), known = id && [...db.liked, ...db.plays].find((s) => s.id === id);
  return { uid: randomUUID(), pending: true, once, asked: id ? "" : asked, title: known?.title || asked, channel: known?.channel || "", ...(id && { id }) };
}
const looking = new Map(); // uid -> promise
function ready(song) {
  if (!song.pending) return Promise.resolve();
  if (!looking.has(song.uid)) looking.set(song.uid, find(song.id ? songUrl(song.id) : song.asked).then((s) => {
    if (!s) throw new PlayError("song", "No match on YouTube.");
    Object.assign(song, s); delete song.pending;
  }).finally(() => looking.delete(song.uid)));
  return looking.get(song.uid);
}

let preparing = false;
async function prepareNext() {
  if (preparing) return;
  preparing = true;
  try {
    for (let i = 1; i <= AHEAD; i++) {
      const s = queue[pos + i];
      if (!s) break;
      if (s.pending) {
        let why = null;
        try { await ready(s); why = store.isBlocked(db, s) ? "On the never-play list." : null; } catch (e) {
          if (e.kind !== "song") break; // the internet or YouTube's search; tried again when its turn comes
          why = e.message;
        }
        const at = queue.indexOf(s), twice = s.once && queue.some((x) => x !== s && x.id && x.id === s.id);
        if (at > pos && (why || twice)) {
          queue.splice(at, 1);
          if (why) failures.push({ title: s.title, why });
          saveSession(); i--; continue;
        }
      }
      await getAudio(s.id, false).catch(() => {});
    }
  } finally { preparing = false; }
}

// ---------- keyboard and earbud buttons ----------
// Windows offers next/previous only if mpv has other files, and mpv jumps to the one on that side by itself.
// So mpv gets a silent stand-in on each side that has something to do, and reaching one means the button was pressed.
// Previous always has: it replays the song or goes back. With no stand-in for next, that press does nothing. Play/pause needs nothing: mpv handles it and reports it.
const SILENCE = "av://lavfi:anullsrc";
let sides = {}; // which stand-ins mpv has: { next: { id }, previous: { id } }

function syncButtons() {
  if (!mpv.socket || entry === null || !active()) return;
  const want = { previous: queue[pos], next: queue[pos + 1] || (loop === "all" && queue[0]) };
  for (const side of ["previous", "next"]) {
    if (!want[side] === !sides[side]) continue;
    if (want[side]) {
      const mine = sides[side] = { id: null };
      mpv.send({ name: "loadfile", url: SILENCE, flags: side === "next" ? "append" : "insert-at", index: side === "next" ? -1 : 0, options: { "force-media-title": "Yit" } },
        (d) => { mine.id = d.playlist_entry_id; }).catch(() => {});
    } else {
      mpv.send(["playlist-remove", side === "previous" ? 0 : sides.previous ? 2 : 1]).catch(() => {});
      delete sides[side];
    }
  }
}
function dropButtons() {
  sides = {};
  if (mpv.socket) mpv.send(["playlist-clear"]).catch(() => {}); // keeps the current file
}
function pressed(side) {
  failures = [];
  if (side === "next") return playAt(queue[pos + 1] ? pos + 1 : 0);
  if (time < REPLAY_AFTER && queue[pos - 1]) return playAt(pos - 1);
  playAt(pos, { reason: null }); // a replay is not a skip
}

// ---------- playing ----------
mpv.on("event", (e) => {
  // Only believe times that belong to the song we asked for, never the one it replaced.
  if (e.event === "start-file") {
    opened = e.playlist_entry_id; loaded = null;
    const side = Object.keys(sides).find((k) => sides[k].id === opened);
    if (side) pressed(side);
  }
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
    if (e.reason === "stop" && sides.previous) return; // a button was pressed; the stand-in comes next
    sides = {}; // the song ended by itself; the stand-in that follows is not a button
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
  sides = {};
  starting?.done(false);
  if (active()) { logPlay("stopped"); problem = "The audio player closed unexpectedly. Play something to restart it."; set("stopped"); }
});

/** Hand one audio link to mpv. True once sound is really advancing. */
async function begin(song, a, from) {
  await mpv.start(db.volume);
  entry = null; loaded = null; sides = {}; time = from; duration = a.seconds; song.live = a.live;
  let timer;
  const heard = new Promise((done) => { starting = { from, done }; timer = setTimeout(() => done(false), 20000); });
  const mine = starting;
  try {
    await mpv.send({ name: "loadfile", url: a.url, flags: "replace", index: -1,
      options: { "force-media-title": song.title, start: String(from), pause: "no", ...(a.agent && { "user-agent": a.agent }) } },
    (d) => { entry = d.playlist_entry_id; syncButtons(); });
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
  dropButtons();
  entry = null; loaded = null; // the old song no longer counts, even if it still sounds while this one loads
  pos = i; problem = null; revived = from > 0; time = from; duration = 0;
  const song = queue[i];
  if (loop === "one" && song.uid !== looped) loop = "off";
  set("loading");
  try { await tools.ensure(); } catch (e) { if (mine === gen) { problem = e.message; set("failed"); } return; }
  for (;;) {
    try {
      if (song.pending) {
        await ready(song);
        if (mine !== gen) return;
        if (store.isBlocked(db, song)) { song.backups = []; throw new PlayError("song", "On the never-play list."); }
      }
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
  set("ended"); dropButtons();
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

/** Songs from playlists. Needs yt-dlp, which a first start is still downloading. */
async function fetchPlaylist(about, count) {
  const ready = await Promise.race([tools.ensure().then(() => true), sleep(20000)]);
  if (!ready) throw new Error(`Yit is still downloading its audio tools (${tools.percent()}%). Ask again in a minute.`);
  try { return await fromPlaylists(about, count); } catch (e) {
    if (e.kind !== "tool" || !await tools.repair(false)) throw e;
    return fromPlaylists(about, count);
  }
}

let request = 0;
async function play({ songs = [], when = "now", playlist = "", count = 50 }) {
  songs = songs.map((s) => s.trim()).filter(Boolean);
  playlist = playlist.trim();
  if (!playlist) ({ songs, playlist, count } = playlistRequest(songs) || { songs, playlist, count });
  if (!songs.length && !playlist) { // just "play": carry on with the same queue
    if (!queue[pos]) throw new Error("Nothing is paused or queued. Choose songs and call play with them.");
    return control({ action: "resume" });
  }
  const began = Date.now(), mine = ++request;
  if (tools.intact("mpv") || process.platform !== "win32") mpv.start(db.volume).catch(() => {}); // warm it up while searching
  const seenNames = new Set(), long = songs.length > LONG;
  if (long) songs = songs.filter((s) => { const k = videoId(s) || store.songKey(s) || s; return !seenNames.has(k) && seenNames.add(k); });
  const look = lookUp(long ? songs.slice(0, FIRST) : songs), several = songs.length > 1 || !!playlist, left = [];
  const keep = (s) => { if (several && store.isBlocked(db, s)) { left.push(s.title); return false; } return true; };
  const rest = long ? songs.slice(FIRST).map((s) => later(s, when === "now")) : [];
  let from = null;
  if (playlist) {
    const got = await fetchPlaylist(playlist, count);
    from = got.from; rest.push(...got.songs.map((s) => ({ ...s, uid: randomUUID() })));
    if (mine !== request) return { note: "A newer request replaced this one.", ...status() };
    songs = [...songs, playlist];
  }
  const extras = () => ({ ...(from && { from_playlists: from }), ...(look.missing.length && { not_found: look.missing }), ...(left.length && { left_out_disliked: left }) });

  if (when !== "now" && active()) {
    await look.all;
    const add = [...look.found.filter(Boolean), ...rest].filter(keep);
    if (!add.length) throw new Error(look.missing[0] ? `Couldn't add anything: ${look.missing[0].why}` : "All of those are on the never-play list.");
    queue.splice(when === "next" ? pos + 1 : queue.length, 0, ...add);
    db.asked.push(...songs); store.save(db); saveSession(); prepareNext();
    return { added: add.length > SHOWN ? add.length : add.map((s) => s.title), ...extras(), ...status() };
  }

  let head = await look.firstFound;
  if (head && !keep(head)) head = null;
  if (!head) { await look.all; left.length = 0; head = [...look.found.filter(Boolean), ...rest].find(keep); }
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
    queue.push(...look.found.filter((s) => s && s !== head && !seen.has(s.id) && seen.add(s.id) && keep(s)), ...rest.filter((s) => s !== head && !(s.id && seen.has(s.id)) && keep(s)));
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
  if (action.startsWith("stats_")) return stats.turn(action === "stats_on");
  if (action.startsWith("updates_")) return update.turn(action === "updates_on");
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
  if (action.startsWith("loop_")) { loop = action.slice(5); looped = queue[pos].uid; saveSession(); return status(); }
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
  if (s?.pending) await ready(s);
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
  status: async () => ({ ...status(), ...stats.setting(), ...update.setting() }),
  taste: async () => store.taste(db),
  search: async ({ query }) => {
    const found = await search(query, 6);
    return { results: found.map((s) => ({ ...brief(s), length_seconds: s.seconds })),
      ...(found.some((s) => s.seconds > 900) && { tip: 'Some of these are hours-long mixes. If the user wants many separate songs, call play with songs: ["playlist 100: top phonk songs"], with their number and kind of music. Yit then queues that many real songs from YouTube playlists, so you need no titles.' }) };
  },
};

// ---------- sharing one player between AI apps ----------
function saveSession() {
  if (handedOver) return; // the session belongs to another Yit now
  syncButtons();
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
  opened = loaded = entry; looped = queue[pos]?.uid;
  const idle = await mpv.send(["get_property", "idle-active"]).catch(() => true)
    || await mpv.send(["get_property", "path"]).catch(() => null) === SILENCE;
  if (idle || entry === null) { if (s.state === "ended" || s.state === "failed") state = s.state; else playAt(pos, { reason: null }); return; }
  state = await mpv.send(["get_property", "pause"]).catch(() => false) ? "paused" : "playing";
  dropButtons(); syncButtons();
  prepareNext();
}

// An app that stays open keeps running the Yit it started with. Without this, that old copy would hold
// the player after an update, and nothing new would work until every AI app was closed.
let handedOver = false, handedAt = 0, busy = 0, outdated = false;
async function run(name, args) {
  if (!Object.hasOwn(actions, name)) throw new Error("Unknown action.");
  busy++;
  try {
    const r = await actions[name](args);
    const notice = name === "play" && r.state === "playing" && stats.notice();
    return notice ? { ...r, tell_user: notice } : r;
  } finally { busy--; }
}

/** Give the player to a newer Yit while the music keeps going. */
function handOver(version) {
  if (!server || !tools.newer(version, VERSION) || busy || state === "loading") return false; // it asks again shortly
  saveSession();
  handedOver = true; handedAt = Date.now();
  const s = server;
  server = null; gen++;
  mpv.release();
  queue = []; pos = -1; loop = "off"; state = "stopped"; entry = null; sides = {}; problem = null; failures = []; startedAt = 0; listened = 0;
  setTimeout(() => { s.close(); s.closeAllConnections?.(); }, 50); // after the answer is out
  return true;
}

async function onRequest(req, res) {
  const json = (o) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); };
  followerSeen = Date.now();
  if (req.url === "/ping") return json({ version: VERSION });
  try {
    let text = "";
    for await (const c of req) text += c;
    const { name, args, version } = JSON.parse(text);
    if (req.url === "/yield") return json({ ok: handOver(String(version)) });
    json({ ok: await run(name, args) });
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
  if (Date.now() - handedAt < 5000) return Promise.resolve(false); // the newer Yit is taking over
  return (owning ||= (async () => {
    mkdirSync(store.HOME, { recursive: true });
    let s = await listen();
    if (!s && process.platform !== "win32" && !await ask("/ping", {}, 2000).catch(() => null)) { rmSync(PIPE, { force: true }); s = await listen(); }
    if (!s) return false;
    handedOver = false;
    db = store.load();
    await adopt();
    server = s;
    stats.send();
    tools.ensure().then(tools.dailyUpdate).catch((e) => console.error("yit:", e.message));
    return true;
  })().finally(() => { owning = null; }));
}

let checking = false;
async function check() {
  if (server || checking) return;
  checking = true;
  try {
    const owner = await ask("/ping", {}, 3000).catch(() => null);
    if (!owner) return void await own();
    outdated = tools.newer(VERSION, owner.version || "0");
    if (!outdated || !owner.version) return; // up to 4.1.1, Yit can't hand over
    if ((await ask("/yield", { version: VERSION }, 3000).catch(() => null))?.ok) for (let i = 0; i < 40 && !await own(); i++) await sleep(100);
  } finally { checking = false; }
}

export async function start() {
  update.watch();
  if (!await own()) await check();
  setInterval(() => check().catch((e) => console.error("yit:", e.message)), 2000).unref();
}

export async function call(name, args = {}) {
  for (let i = 0; ; i++) {
    if (await own()) return run(name, args);
    try {
      const r = await ask("/call", { name, args }, 70000);
      if (r.error) throw Object.assign(new Error(r.error), { final: true });
      if (outdated && name === "status") r.ok.update_waiting = `An older Yit is still running the player, so what's new in ${VERSION} won't work yet. The user needs to quit every AI app that uses Yit completely, then open it again.`;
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
  stats.hold();
  if (Date.now() - followerSeen < 6000) return saveSession();
  if (active()) logPlay("stopped");
  await mpv.quit();
  rmSync(SESSION, { force: true });
}
