// Two AI apps at once, one closing, then the last one crashing.
import { connect, wait } from "./client.mjs";
import { execSync } from "node:child_process";
const home = process.argv[2], ok = (n, p, i) => console.log(p ? "PASS" : "FAIL", n, p ? "" : JSON.stringify(i));
const alive = () => execSync('powershell -NoProfile -Command "(Get-CimInstance Win32_Process -Filter \\"Name=\'mpv.exe\'\\").CommandLine"').toString().replaceAll("/", "\\").includes(home.replaceAll("/", "\\"));
const a = await connect(home), b = await connect(home);
let r = await a.call("play", { songs: ["Michael Jackson - Billie Jean", "PSY - Gangnam Style"] });
let s = await b.call("status"); ok("second app sees the same music", s.now_playing?.title === r.now_playing?.title && s.state === "playing", s);
await wait(3000); await a.close(); await wait(4000);
s = await b.call("status"); ok("music survives the first app closing", s.state === "playing" && s.now_playing.title === r.now_playing.title && s.now_playing.position_seconds >= 5, s);
s = await b.call("control", { action: "next" }); ok("second app is now in control", s.state === "playing" && /gangnam/i.test(s.now_playing.title), s);
process.kill(b.pid, "SIGKILL"); await wait(1000); const before = alive(); await wait(17000);
ok("after a crash the music stops by itself", before && !alive(), { before, after: alive() });
