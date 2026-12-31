// Everything Yit remembers about your music, in one local JSON file. None of it is uploaded.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { songUrl } from "./youtube.js";

export const HOME = process.env.YIT_HOME || join(homedir(), ".yit");
/** Private channel names. A pipe, not a network port, so no website can reach it. */
export const pipe = (name) => {
  const id = createHash("sha256").update(HOME.toLowerCase()).digest("hex").slice(0, 10);
  return process.platform === "win32" ? `\\\\.\\pipe\\yit-${id}-${name}` : join(HOME, `${name}.sock`);
};
const FILE = join(HOME, "music.json");
const HALF_LIFE_DAYS = 45, MAX_PLAYS = 5000;

const EMPTY = () => ({ liked: [], disliked: [], blockedArtists: [], plays: [], asked: [], volume: 80 });

export function load() {
  let text;
  try { text = readFileSync(FILE, "utf8"); } catch { return EMPTY(); }
  try { return { ...EMPTY(), ...JSON.parse(text) }; } catch {
    renameSync(FILE, `${FILE}.broken-${Date.now()}`); // keep it; never overwrite someone's history
    return EMPTY();
  }
}

export function save(db) {
  mkdirSync(HOME, { recursive: true });
  db.plays = db.plays.slice(-MAX_PLAYS);
  db.asked = db.asked.slice(-200);
  writeFileSync(`${FILE}.tmp`, JSON.stringify(db));
  renameSync(`${FILE}.tmp`, FILE);
}

/** How a listen went: finished / played / skipped / ignored. */
export function outcome({ reason, listened = 0, duration = 0 }) {
  if (reason === "error") return "ignored";
  const share = duration ? listened / duration : 0;
  if (reason === "ended" && (share > 0.6 || !duration)) return "finished";
  if (share >= 0.5 || listened >= 120) return "played";
  if (reason === "skipped") return "skipped";
  return listened >= 30 ? "played" : "ignored";
}

const WEIGHT = { finished: 1, played: 0.6, skipped: -1, ignored: 0 };

export function partOfDay(date = new Date()) {
  const h = date.getHours();
  return h < 5 ? "night" : h < 12 ? "morning" : h < 17 ? "afternoon" : h < 22 ? "evening" : "night";
}

/** The same song often has many uploads, so compare the name (without "(Official Video)") as well as the video. */
export const songKey = (t) => (t || "").replace(/[([][^)\]]*[)\]]/g, " ").toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu)?.join(" ") || "";
const same = (a, b) => !!songKey(a) && songKey(a) === songKey(b);
export const isSameSong = (a, b) => (!!a.id && a.id === b.id) || same(a.title, b.title) || same(a.asked, b.asked);

export const isBlocked = (db, s) => db.disliked.some((d) => isSameSong(d, s))
  || db.blockedArtists.some((a) => `${s.title} ${s.channel} ${s.asked || ""}`.toLowerCase().includes(a.toLowerCase()));

export function taste(db, now = Date.now()) {
  const by = new Map();
  for (const p of db.plays) {
    const how = outcome(p);
    if (how === "ignored") continue;
    const s = by.get(p.id) || { ...p, score: 0, plays: 0, skips: 0, now: 0 };
    const w = WEIGHT[how] * 0.5 ** ((now - p.at) / 86400000 / HALF_LIFE_DAYS);
    s.score += w;
    if (how === "skipped") s.skips++; else s.plays++;
    if (w > 0 && partOfDay(new Date(p.at)) === partOfDay(new Date(now))) s.now += w;
    by.set(p.id, s);
  }
  for (const l of db.liked) by.set(l.id, { plays: 0, skips: 0, now: 0, ...l, ...by.get(l.id), score: (by.get(l.id)?.score || 0) + 3 });
  const songs = [...by.values()].filter((s) => !isBlocked(db, s));
  const show = (s) => ({ title: s.title, channel: s.channel, url: songUrl(s.id), plays: s.plays, ...(s.skips && { skips: s.skips }) });
  const top = (key, n) => songs.filter((s) => s[key] > 0).sort((a, b) => b[key] - a[key]).slice(0, n).map(show);
  const heard = db.plays.filter((p) => outcome(p) !== "ignored");
  return {
    local_time: new Date(now).toLocaleString("en", { weekday: "long", hour: "numeric", minute: "2-digit" }),
    part_of_day: partOfDay(new Date(now)),
    songs_heard: heard.length,
    favorites: db.liked.slice(-40).reverse().map((s) => ({ title: s.title, channel: s.channel, url: songUrl(s.id) })),
    most_played: top("score", 20),
    usually_played_at_this_time: top("now", 8),
    recent: heard.slice(-15).reverse().map((p) => ({ title: p.title, channel: p.channel, how: outcome(p) })),
    often_skipped: songs.filter((s) => s.skips >= 2 && s.skips > s.plays).slice(0, 10).map(show),
    recent_requests: [...new Set(db.asked.slice().reverse())].slice(0, 20),
    never_play: { songs: db.disliked.slice(-30).map((s) => s.title), artists: db.blockedArtists },
    ...(heard.length < 10 && { note: "Little history yet. Use the conversation, or ask one short question about their taste." }),
  };
}
