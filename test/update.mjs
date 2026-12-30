// A newer Yit takes the player from an older one that is still open: update.mjs <home> [a Yit from before 4.1.2]
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { connect, wait } from "./client.mjs";
const [home, ancient] = process.argv.slice(2); let bad = 0;
const ok = (n, p, i) => { if (!p) bad++; console.log(p ? "PASS" : "FAIL", n, p ? "" : JSON.stringify(i).slice(0, 600)); };
const SERVER = process.env.YIT_SERVER || fileURLToPath(new URL("../dist/server.mjs", import.meta.url));
const { version } = JSON.parse(readFileSync("package.json", "utf8")), older = join(home, "older.mjs");
writeFileSync(older, readFileSync(SERVER, "utf8").replaceAll(`"${version}"`, '"4.1.1"'));
const T = (r) => r.now_playing?.title, songs = ["Michael Jackson - Billie Jean", "Toto - Africa", "Queen - Bohemian Rhapsody"]; // none from buttons.mjs, which presses buttons by title
const old = await connect(home, { YIT_SERVER: older });
let a = await old.call("play", { songs }), now = await connect(home); await wait(3500);
let b = await now.call("status");
ok("music and queue carry over", b.state === "playing" && T(a) === T(b) && b.up_next.length === 2 && b.now_playing.position_seconds >= 2 && !b.update_waiting, { a, b });
b = await old.call("control", { action: "next" }); ok("the older app still controls it", b.state === "playing" && T(b) !== T(a) && b.up_next.length === 1, b);
b = await now.call("control", { action: "pause" }); await old.close(); await wait(2500);
b = await now.call("status"); ok("closing the older app changes nothing", b.state === "paused" && b.up_next.length === 1, b);
b = await now.call("play"); ok("resumes after the handover", b.state === "playing" && b.up_next.length === 1, b);
const again = await connect(home, { YIT_SERVER: older }); await wait(2500); await now.close(); await wait(4000);
b = await again.call("status"); ok("an older Yit takes over when the newer one closes", b.state === "playing" && b.up_next.length === 1, b);
await again.call("control", { action: "stop" }); await again.close(); await wait(1500);
if (ancient) {
  const x = await connect(home, { YIT_SERVER: ancient }); await x.call("play", { songs: songs.slice(0, 1) });
  const y = await connect(home); await wait(2500);
  b = await y.call("status"); ok("says a restart is needed when it can't take over", b.state === "playing" && /quit/i.test(b.update_waiting), b);
  await x.call("control", { action: "stop" }); await x.close(); await y.close();
}
console.log(bad ? `${bad} FAILED` : "all update checks pass", now.log().trim());
