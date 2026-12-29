// Starts with the July yt-dlp that no longer works, and expects Yit to fix itself.
import { connect, wait } from "./client.mjs";
import { mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from "node:fs";
const home = process.argv[2], old = JSON.parse(readFileSync(process.argv[3], "utf8")), a = old.assets.find((x) => x.name === "yt-dlp_win.zip");
mkdirSync(home, { recursive: true });
writeFileSync(`${home}/tools.json`, JSON.stringify({ checked: Date.now(), ytdlp: { version: old.tag_name, exe: "yt-dlp.exe", size: a.size, url: a.browser_download_url, sha256: a.digest.slice(7) } }));
let y = await connect(home);
let r = await y.call("play", { songs: ["Ed Sheeran - Shape of You"] });
for (let i = 0; i < 8 && r.state === "loading"; i++) { await wait(3000); r = await y.call("status"); }
console.log("repair:", r.state, "|", r.now_playing?.title, "| tools now:", readdirSync(`${home}/tools`).join(", "));
console.log("log:", y.log().trim()); await y.close();
rmSync(`${home}/tools/deno-2.9.10/deno.exe`); // what we saw happen in the Temp folder
y = await connect(home); r = await y.call("play", { songs: ["https://youtu.be/dQw4w9WgXcQ"] });
for (let i = 0; i < 8 && r.state === "loading"; i++) { await wait(3000); r = await y.call("status"); }
console.log("deleted tool:", r.state, "|", r.now_playing?.title, "| deno back:", readdirSync(`${home}/tools/deno-2.9.10`).includes("deno.exe")); await y.close();
