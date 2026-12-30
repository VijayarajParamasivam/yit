// Anonymous totals: how many people use Yit and for how many minutes. Only what message() returns is ever
// sent: no songs, searches, names or IDs. Nothing leaves this computer before the user has been told.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HOME } from "./store.js";

const COUNTER = process.env.YIT_STATS_URL ?? (process.env.YIT_SILENT ? "" : __STATS_URL__);
const FILE = join(HOME, "stats.json");
const WAIT = Number(process.env.YIT_STATS_WAIT ?? 600) * 1000; // after telling the user, time to say no
const EVERY = Number(process.env.YIT_STATS_EVERY ?? 3600) * 1000;
const RETRY = 300 * 1000; // after a message didn't arrive; doubles each time, up to EVERY
const MOST = 240; // minutes in one message
export const NOTICE = 'Yit counts how many people use it and for how many minutes, anonymously. It never sends songs, searches or who you are. To turn this off, say "turn off Yit stats". Details: https://github.com/VijayarajParamasivam/yit/blob/master/PRIVACY.md';

const read = () => { try { return JSON.parse(readFileSync(FILE, "utf8")); } catch { return {}; } };
function write(s) {
  mkdirSync(HOME, { recursive: true });
  writeFileSync(`${FILE}.tmp`, JSON.stringify(s));
  renameSync(`${FILE}.tmp`, FILE);
}
const off = /^(1|true|yes|on)$/i.test(process.env.DO_NOT_TRACK || "") || /^(off|0|no|false)$/i.test(process.env.YIT_STATS || "");
const enabled = (s = read()) => !!COUNTER && !off && !s.off;
export const setting = () => (COUNTER ? { usage_stats: enabled() ? "on" : "off" } : {});

export function turn(on) {
  const { counted, month, off: wasOff } = read(); // kept, so turning it back on isn't a new install
  if (!on) write({ off: true, counted, month }); // forgets the minutes not sent yet
  else if (wasOff) write({ counted, month, toldAt: Date.now() });
  return { usage_stats: enabled() ? "on" : "off", ...(on && off && { note: "This computer's settings (DO_NOT_TRACK or YIT_STATS) keep it off." }) };
}

/** Shown once, with the first music. */
export function notice() {
  const s = read();
  if (!enabled(s) || s.toldAt) return null;
  write({ ...s, toldAt: Date.now() });
  return NOTICE;
}

export function source(path = import.meta.url) {
  if (process.env.YIT_FROM === "mcpb") return "mcpb";
  return /\/node_modules\/yit-mcp\//.test(path) ? "npm" : "other";
}
const month = (now) => new Date(now).toISOString().slice(0, 7);
export const message = (s, now = Date.now()) => ({
  minutes: Math.min(MOST, Math.floor((s.seconds || 0) / 60)), version: __VERSION__, from: source(),
  first: !s.counted, new_month: s.month !== month(now),
});

export function add(seconds) {
  try {
    const s = read();
    if (!enabled(s) || !(seconds > 0)) return;
    write({ ...s, seconds: Math.round((s.seconds || 0) + seconds) });
    send();
  } catch (e) { console.error("yit: could not save the usage count:", e.message); }
}

let sending = false;
/** Closing: keep the minutes for next time, since a message cut off halfway could be counted twice. */
export const hold = () => { sending = true; };
const pause = (s) => (s.fails ? Math.min(EVERY, RETRY * 2 ** (s.fails - 1)) : EVERY);
/** At most one message an hour arrives. Never in the way of the music. */
export async function send(now = Date.now()) {
  const s = read();
  if (sending || !enabled(s) || !s.toldAt || now - s.toldAt < WAIT || now - (s.triedAt || 0) < pause(s) || !(s.seconds >= 60)) return;
  sending = true;
  const m = message(s, now);
  try {
    write({ ...s, triedAt: now });
    let arrived, problem;
    try {
      const r = await fetch(COUNTER, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(m), signal: AbortSignal.timeout(10000) });
      if (!(arrived = r.ok)) problem = `the counter answered ${r.status}`;
    } catch (e) { arrived = e.name === "TimeoutError"; problem = `${e.name} ${e.cause?.code || e.message}`; } // it may have been counted; better to miss some than to count twice
    const after = read(); // the user may have turned it off, or another song may have ended
    if (after.off) return;
    if (arrived) write({ ...after, seconds: Math.max(0, (after.seconds || 0) - m.minutes * 60), counted: true, month: month(now), fails: undefined, problem });
    else write({ ...after, fails: (after.fails || 0) + 1, problem });
  } catch (e) { console.error("yit: could not save the usage count:", e.message); } finally { sending = false; }
}
