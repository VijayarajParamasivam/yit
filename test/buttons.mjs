// Presses the real Windows media buttons while songs play silently: buttons.mjs <home>
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { connect, wait } from "./client.mjs";
const home = process.argv[2], ps = join(dirname(fileURLToPath(import.meta.url)), "media-buttons.ps1");
const run = (title, press, times) => new Promise((ok) => execFile("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ps, title, ...(press ? [press, String(times)] : [])], (_e, out) => ok(out.trim())));
// On a busy PC Windows can show the last song's title a little longer, so there is nothing to press yet. Only that is retried, never a press.
async function win(title, press = "", times = 1) {
  for (let i = 1; ; i++) {
    const out = await run(title, press, times);
    if (!press || out.includes("pressed") || i === 6) { if (press && (i > 1 || !out.includes("True"))) console.log(`     (${press} on ${title}: try ${i}: ${out.split("\n").pop() || "title not shown"})`); return out; }
    await wait(500);
  }
}
const y = await connect(home), T = (r) => r.now_playing?.title || "", at = (r) => r.now_playing?.position_seconds, ctl = (action, value) => y.call("control", { action, value });
let bad = 0; const ok = (name, good, r) => { console.log(good ? "PASS" : "FAIL", name, good ? "" : JSON.stringify(r)); bad += !good; };
const becomes = async (test, ms = 20000) => { let r; for (const end = Date.now() + ms; Date.now() < end; await wait(150)) if (test(r = await y.call("status"))) break; return r; };
const on = (re) => (x) => x.state === "playing" && re.test(T(x)), D = /despacito/i, G = /gangnam/i;
let r = await y.call("play", { songs: ["Luis Fonsi - Despacito", "PSY - Gangnam Style", "Dua Lipa - Levitating"] });
await wait(6000); let w = await win("Despacito");
ok("pause, next and previous lit", /pause:True.*next:True prev:True/.test(w), w);
await win("Despacito", "pause"); r = await becomes((x) => x.state === "paused", 4000); ok("pause button", r.state === "paused", r);
await win("Despacito", "play"); r = await becomes(on(D), 4000); ok("play button", on(D)(r), r);
await ctl("seek", 60); await win("Despacito", "prev"); r = await becomes((x) => on(D)(x) && at(x) < 20); ok("previous on the first song replays it", on(D)(r) && at(r) < 20 && r.up_next.length === 2, r);
let t = Date.now(); await win("Despacito", "next"); r = await becomes(on(G)); ok(`next button (${((Date.now() - t) / 1000).toFixed(1)}s)`, on(G)(r) && r.up_next.length === 1, r);
await ctl("seek", 60); await win("Gangnam", "prev"); r = await becomes((x) => at(x) < 20 && x.state === "playing"); ok("previous after 3 seconds replays the song", on(G)(r) && at(r) < 20 && r.up_next.length === 1, r);
await ctl("restart"); await ctl("pause"); r = await y.call("status"); const early = at(r); await win("Gangnam", "prev"); r = await becomes(on(D)); ok(`previous in the first 3 seconds goes back (at ${early}s)`, early < 3 && on(D)(r) && r.up_next.length === 2, r);
await win("Despacito", "next"); await becomes(on(G)); await ctl("seek", 60); await win("Gangnam", "prev", 2); r = await becomes(on(D)); ok("pressing previous twice goes back", on(D)(r) && r.up_next.length === 2, r);
await ctl("loop_one"); r = await y.call("status"); await ctl("seek", r.now_playing.length_seconds - 3); await wait(3500); r = await becomes((x) => on(D)(x) && at(x) < 20); ok("looped song starts again", on(D)(r) && at(r) < 20 && r.loop === "one", r);
await ctl("seek", 60); await win("Despacito", "prev"); r = await becomes((x) => on(D)(x) && at(x) < 20); ok("replaying a looped song keeps the loop", on(D)(r) && at(r) < 20 && r.loop === "one", r);
await win("Despacito", "next"); r = await becomes(on(G)); ok("next leaves the loop and ends it", on(G)(r) && r.loop === "off", r);
await ctl("clear_queue"); await wait(700); await ctl("seek", 30); await win("Gangnam", "next"); await wait(1500); r = await y.call("status"); ok("next on the last song changes nothing", on(G)(r) && at(r) >= 30, r);
await ctl("loop_all"); await wait(700); await win("Gangnam", "next"); r = await becomes(on(D)); ok("loop all: next goes round", on(D)(r) && r.loop === "all", r);
await ctl("loop_off"); await ctl("pause"); await win("Despacito", "next"); r = await becomes(on(G)); ok("next while paused plays the next song", on(G)(r), r);
await ctl("loop_one"); r = await y.call("play", { songs: ["Luis Fonsi - Despacito"] }); ok("a new request ends the loop", on(D)(r) && r.loop === "off", r);
await ctl("seek", r.now_playing.length_seconds - 3); r = await becomes((x) => x.state === "ended", 10000); await wait(500); w = await win("Yit"); ok("nothing left playing at the end", r.state === "ended" && !/Playing/.test(w), [r, w]);
await ctl("stop"); w = await win(""); ok("stop leaves nothing to press", !/Despacito|Gangnam|Yit/i.test(w), w);
const plays = JSON.parse(readFileSync(join(home, "music.json"), "utf8")).plays; ok("a replay is not logged as a skip", plays.filter((p) => G.test(p.title) && p.reason === "skipped").length <= 4 && plays.some((p) => D.test(p.title) && p.reason === "ended"), plays.map((p) => [p.title.slice(0, 20), p.reason, p.listened]));
await y.close(); console.log(y.log().trim() || "no errors", bad ? `\n${bad} FAILED` : "\nall button checks pass"); process.exit(bad ? 1 : 0);
