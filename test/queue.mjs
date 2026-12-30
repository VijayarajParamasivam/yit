// An old queue must never come back: queue, close the app, another queue, close, then one song.
// node test/queue.mjs <empty or prepared home> [stay]   "stay": a second AI app is open the whole time
import { connect, wait } from "./client.mjs";
const [, , home, stay] = process.argv; let bad = 0;
const ok = (a, p, i) => { if (!p) bad++; console.log(p ? "PASS" : "FAIL", a, p ? "" : JSON.stringify(i)); };
const other = stay && await connect(home);
for (const songs of [["Adele - Hello", "Coldplay - Yellow", "Coldplay - Paradise"], ["Ed Sheeran - Perfect", "Ed Sheeran - Photograph", "Adele - Skyfall"]]) {
  const y = await connect(home), r = await y.call("play", { songs });
  ok(`plays a queue of ${songs.length}`, r.state === "playing" && r.up_next.length === 2, r);
  await y.close(); await wait(stay ? 1000 : 3000);
}
const y = await connect(home), before = await y.call("status");
ok(stay ? "keeps playing while the other app is open" : "nothing is left after every app closed", stay ? before.state === "playing" : before.state === "stopped", before);
const r = await y.call("play", { songs: ["The Weeknd - Blinding Lights"] });
ok("one song means one song", r.state === "playing" && /Blinding/.test(r.now_playing.title) && !r.up_next?.length, r);
await y.call("control", { action: "seek", value: r.now_playing.length_seconds - 4 }); await wait(9000);
const end = await y.call("status"); ok("the music ends after it", end.state === "ended" || end.state === "stopped", end);
await y.call("control", { action: "stop" }); await y.close(); await other?.close();
console.log(bad ? `${bad} FAILED` : "all queue checks pass"); process.exit(bad ? 1 : 0);
