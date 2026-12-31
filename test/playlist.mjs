// Many songs from YouTube playlists in one request: node test/playlist.mjs <prepared home>
import { connect, wait } from "./client.mjs";
const y = await connect(process.argv[2]); let bad = 0;
const ok = (n, p, i) => { if (!p) bad++; console.log(p ? "PASS" : "FAIL", n, p ? "" : JSON.stringify(i).slice(0, 700)); };
const T = (r) => r.now_playing?.title || "";
let r = await y.call("play", { playlist: "top phonk songs", count: 100, when: "end" });
console.log(`100 songs in ${r.ms} ms from`, r.from_playlists, "\n ", [T(r), ...(r.up_next || [])].slice(0, 8).join("\n  "));
ok("queues 100 real songs and plays the first", r.state === "playing" && r.up_next_total === 99, r);
const first = T(r); r = await y.call("control", { action: "next" }); ok("skips on", r.state === "playing" && T(r) !== first, r);
r = await y.call("play", { playlist: "https://www.youtube.com/playlist?list=PL_DaWb6RFQc39EDKQ-P3iEtg7osX8jfb-", count: 10, when: "end" }); ok("adds a linked playlist to the end", r.added?.length === 10 && r.up_next_total === 108, r);
r = await y.call("play", { songs: ["Adele - Hello"], playlist: "adele hits", count: 5 }); ok("named songs come first", /hello/i.test(T(r)) && r.up_next.length >= 4 && r.up_next.length <= 5 && !r.up_next.some((t) => /adele - hello/i.test(t)), r);
r = await y.call("play", { playlist: "https://www.youtube.com/playlist?list=PLaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }); ok("a dead playlist says so and changes nothing", !!r.error && (await y.call("status")).up_next.length >= 4, r); console.log("  said:", r.error);
await y.call("control", { action: "stop" }); await y.close();
console.log(bad ? `${bad} FAILED` : "all playlist checks pass", y.log().trim()); process.exit(bad ? 1 : 0);
