import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.YIT_HOME = mkdtempSync(join(tmpdir(), "yit-unit-"));
const { pick, playlistId, playlistRequest, videoId, rank } = await import("../src/youtube.js");
const store = await import("../src/store.js");
const { explain } = await import("../src/engine.js");
const { newer } = await import("../src/tools.js");

test("reads every kind of YouTube link, and only YouTube links", () => {
  const id = "dQw4w9WgXcQ";
  for (const u of [`https://www.youtube.com/watch?v=${id}&t=3`, `https://youtu.be/${id}?si=x`, `https://youtube.com/shorts/${id}`,
    `https://www.youtube.com/live/${id}`, `https://music.youtube.com/watch?v=${id}`, `https://m.youtube.com/watch?list=x&v=${id}`]) assert.equal(videoId(u), id, u);
  for (const u of ["kaavaalaa", "Californica", `https://evil.com/watch?v=${id}`, "https://youtu.be/--exec", ""]) assert.equal(videoId(u), null, u);
});
test("puts the real song above covers and loops unless asked", () => {
  const s = [{ title: "Song (Karaoke)", seconds: 200 }, { title: "Song 10 Hours", seconds: 36000 }, { title: "Song (Official)", seconds: 200 }];
  assert.equal(rank("artist song", s)[0].title, "Song (Official)");
  assert.equal(rank("song karaoke", s)[0].title, "Song (Karaoke)");
  assert.equal(rank("Anirudh - Hukum", [{ title: "Anirudh's Rocking Performance of Hukum | Audio Launch", seconds: 260 }, { title: "Hukum Lyric Video", seconds: 210 }])[0].title, "Hukum Lyric Video");
  assert.equal(rank("Adele - Hello", [{ title: "GEN Z REACTS TO ADELE - HELLO! (FIRST TIME HEARING)", seconds: 600 }, { title: "Hello (Lyrics)", seconds: 295 }, { title: "Adele Hello Lyrics", seconds: 295 }]).at(-1).title.slice(0, 5), "GEN Z");
});
test("tells finished, skipped and failed listens apart", () => {
  assert.equal(store.outcome({ reason: "ended", listened: 190, duration: 200 }), "finished");
  assert.equal(store.outcome({ reason: "skipped", listened: 40, duration: 200 }), "skipped");
  assert.equal(store.outcome({ reason: "skipped", listened: 150, duration: 200 }), "played");
  assert.equal(store.outcome({ reason: "stopped", listened: 5, duration: 200 }), "ignored");
});
test("taste ranks finished songs up, skips down, and hides blocked artists", () => {
  const now = Date.now(), p = (id, title, reason, listened) => ({ id, title, channel: "c", at: now - 1000, reason, listened, duration: 200 });
  const t = store.taste({ liked: [{ id: "L", title: "Liked", channel: "c" }], disliked: [], blockedArtists: ["badguy"], asked: ["x", "x"],
    plays: [p("A", "Good", "ended", 195), p("B", "Meh", "skipped", 5), p("B", "Meh", "skipped", 5), p("C", "BadGuy - Tune", "ended", 195)] }, now);
  assert.deepEqual(t.most_played.map((s) => s.title), ["Liked", "Good"]);
  assert.deepEqual(t.often_skipped.map((s) => s.title), ["Meh"]);
  assert.deepEqual(t.recent_requests, ["x"]);
});
test("a damaged history file is kept, not overwritten", () => {
  writeFileSync(join(store.HOME, "music.json"), "{broken");
  assert.deepEqual(store.load().plays, []);
  assert.ok(readdirSync(store.HOME).some((f) => f.includes("broken")));
});
test("only blames yt-dlp when it is yt-dlp's fault", () => {
  assert.equal(explain("ERROR: [youtube] dQw4w9WgXcQ: Private video. Sign in").kind, "song");
  assert.equal(explain("ERROR: [youtube] dQw4w9WgXcQ: Sign in to confirm you're not a bot.").kind, "bot");
  assert.equal(explain("ERROR: Unable to download: <urlopen error [Errno 11001] getaddrinfo failed>").kind, "network");
  assert.equal(explain("ERROR: [youtube] dQw4w9WgXcQ: Requested format is not available. Use --list-formats").kind, "tool");
  assert.equal(explain("ERROR: [youtube] dQw4w9WgXcQ: Video unavailable").kind, "song");
});
test("a disliked song stays out even as a different upload", () => {
  const db = { disliked: [{ id: "1", title: "Artist - Song (Official Video)", asked: "Artist - Song" }], blockedArtists: [] };
  assert.ok(store.isBlocked(db, { id: "2", title: "ARTIST – Song [Lyrics]" }));
  assert.ok(store.isBlocked(db, { id: "3", title: "Something else", asked: "artist song" }));
  assert.ok(!store.isBlocked(db, { id: "4", title: "Artist - Other Song", asked: "" }));
  assert.ok(!store.isBlocked({ ...db, disliked: [{ id: "9", title: "(!!!)" }] }, { id: "8", title: "[???]" }));
});
test("compares versions, nightlies included", () => {
  assert.ok(newer("2026.12.22.232701", "2026.12.12")); assert.ok(newer("2026.12.12", "2026.07.04")); assert.ok(!newer("2026.12.12", "2026.12.12"));
});
test("reads playlist links, and only YouTube's", () => {
  assert.equal(playlistId("https://www.youtube.com/playlist?list=PLT7-N9uBlU2k2ewy7OFqFSWsStFJmVCgm"), "PLT7-N9uBlU2k2ewy7OFqFSWsStFJmVCgm");
  for (const u of ["top phonk songs", "https://evil.com/playlist?list=PLT7-N9uBlU2k2ewy7", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"]) assert.equal(playlistId(u), null, u);
});
test("a playlist can be asked for in the list of songs, for chats from before an update", () => {
  assert.deepEqual(playlistRequest(["playlist 100: top phonk songs"]), { playlist: "top phonk songs", count: 100, songs: [] });
  assert.deepEqual(playlistRequest(["Adele - Hello", "Playlist: https://www.youtube.com/playlist?list=PLx"]), { playlist: "https://www.youtube.com/playlist?list=PLx", count: 50, songs: ["Adele - Hello"] });
  assert.equal(playlistRequest(["playlist 900: x"]).count, 100);
  assert.ok(!playlistRequest(["Artist - My Playlist", "Playlist"]));
});
test("takes each song once from playlists, without mixes, clips or removed videos", () => {
  const s = (id, title, seconds) => ({ id, title, seconds });
  const a = [s("1", "A - One (Official Video)", 180), s("2", "Phonk Mix 2 Hours", 7200), s("3", "[Deleted video]", 0), s("4", "Teaser", 20)], b = [s("5", "A - One [Lyrics]", 181), s("6", "B - Two", 200), s("7", "C - Three", 200)];
  assert.deepEqual(pick([a, b], 100).map((x) => x.id), ["1", "6", "7"]);
  assert.deepEqual(pick([a, b], 2).map((x) => x.id), ["1", "6"]);
});
