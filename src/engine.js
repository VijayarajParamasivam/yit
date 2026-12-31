// Finds songs and turns them into playable audio using yt-dlp.
import { execFile } from "node:child_process";
import { join } from "node:path";
import { HOME } from "./store.js";
import * as tools from "./tools.js";
import { linkInfo, pick, playlistId, quickSearch, rank, songUrl, videoId } from "./youtube.js";

/** kind: "song" (this video can't play), "network", "bot" (YouTube wants a sign-in), or "tool" (yt-dlp looks outdated). */
export class PlayError extends Error { constructor(kind, message) { super(message); this.kind = kind; } }

export function explain(stderr) {
  const line = (stderr.trim().split(/\r?\n/).filter((l) => l.startsWith("ERROR")).pop() || stderr.trim().split(/\r?\n/).pop() || "unknown error")
    .replace(/^ERROR:\s*(\[[^\]]+\]\s*)?([\w-]{11,}:\s*)?(YouTube said:\s*)?/, "").slice(0, 200);
  if (/not a bot/i.test(line)) return new PlayError("bot", "YouTube is asking this connection to prove it isn't a bot. Wait a while and try again.");
  if (/getaddrinfo|timed out|urlopen|connection|network|resolve host|SSL/i.test(line)) return new PlayError("network", "Couldn't reach YouTube. Check the internet connection.");
  if (/private|unavailable|does not exist|removed|not available in your|your country|confirm your age|age.restricted|members|premieres|live event|copyright|terminated/i.test(line)) return new PlayError("song", line);
  return new PlayError("tool", line);
}

function ytdlp(args) {
  const base = ["--no-config", "--no-playlist", "--no-warnings", "--socket-timeout", "15", "--cache-dir", join(HOME, "cache"),
    "--js-runtimes", `deno:${tools.path("deno")}`];
  return new Promise((ok, no) => execFile(tools.path("yt-dlp"), [...base, ...args],
    { windowsHide: true, timeout: 45000, maxBuffer: 64e6, encoding: "utf8", env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" } },
    (err, stdout, stderr) => {
      if (!err) return ok(stdout);
      no(err.killed ? new PlayError("network", "YouTube took too long to answer.") : err.code === "ENOENT" ? new PlayError("tool", "yt-dlp is missing") : explain(stderr || err.message));
    }));
}

/** YouTube hands out some links that are refused from the start and stay refused, so test before use.
 *  Ask for the whole file like the player does (then hang up): refused links still allow tiny requests. */
async function refused(url) {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 5000);
  try { return (await fetch(url, { headers: { Range: "bytes=0-" }, signal: stop.signal })).status === 403; }
  catch { return false; } // can't tell; let the player try
  finally { clearTimeout(timer); stop.abort(); }
}

/** A checked audio link. Quick route first (about 5s), asking again if refused, then the slower thorough route. */
export async function audio(id, thorough) {
  for (let i = 0; !thorough && i < 2; i++) {
    try { return await link(id, false); } catch (e) {
      if (["bot", "network"].includes(e.kind)) throw e;
      if (!e.refused) break;
    }
  }
  return link(id, true);
}

async function link(id, thorough) {
  const quick = thorough ? [] : ["--extractor-args", "youtube:player_client=visionos"];
  const d = JSON.parse(await ytdlp(["-J", "-f", "bestaudio/best", ...quick, "--", songUrl(id)]));
  const f = d.url ? d : d.requested_downloads?.[0];
  if (!f?.url) throw new PlayError("tool", "No audio link came back.");
  if (await refused(f.url)) throw Object.assign(new PlayError("tool", "YouTube refused the audio."), { refused: true });
  const expire = Number(new URL(f.url).searchParams.get("expire")) * 1000;
  return { url: f.url, agent: f.http_headers?.["User-Agent"] || "", seconds: d.duration || 0, live: !!d.is_live, from: (f.available_at || 0) * 1000,
    until: (expire || Date.now() + 3600000) - 600000 };
}

export async function search(query, limit = 5) {
  let songs;
  try { songs = await quickSearch(query); } catch (e) {
    console.error("yit: quick search failed, using yt-dlp:", e.message);
    const d = JSON.parse(await ytdlp(["-J", "--flat-playlist", "--", `ytsearch10:${query}`]));
    songs = (d.entries || []).filter((x) => x?.id).map((x) => ({ id: x.id, title: x.title || x.id, channel: (x.channel || x.uploader || "").replace(/ - Topic$/, ""), seconds: x.duration || 0 }));
  }
  return rank(query, songs).slice(0, limit);
}

const entries = async (url, most) => {
  const d = JSON.parse(await ytdlp(["-J", "--flat-playlist", "--playlist-items", `1:${most}`, "--", url]));
  return { title: d.title || "", list: (d.entries || []).filter((x) => x?.id) };
};
/** Many real songs at once from YouTube playlists: a link to one, or what they should be about ("top phonk"). */
export async function playlist(input, count) {
  const link = playlistId(input);
  const ids = link ? [link] : (await entries(`https://www.youtube.com/results?search_query=${encodeURIComponent(input)}&sp=EgIQAw%253D%253D`, 4)).list.map((x) => x.id);
  const got = await Promise.allSettled(ids.map((id) => entries(`https://www.youtube.com/playlist?list=${encodeURIComponent(id)}`, 100)));
  const good = got.filter((g) => g.status === "fulfilled").map((g) => g.value);
  if (!good.length && got.length) throw got[0].reason;
  const songs = pick(good.map((g) => g.list.map((x) => ({ id: x.id, title: x.title || x.id, channel: (x.channel || x.uploader || "").replace(/ - Topic$/, ""), seconds: x.duration || 0, asked: "", backups: [] }))), count);
  if (!songs.length) throw new PlayError("song", link ? "That playlist has no songs Yit can play. It may be private." : "No playlist with songs came up for that.");
  return { songs, from: good.filter((g) => g.list.some((x) => songs.some((s) => s.id === x.id))).map((g) => g.title) };
}

/** "Artist - Song" or a YouTube link -> a song, plus backups in case the first can't play. */
export async function find(input) {
  const id = videoId(input);
  if (id) return { ...await linkInfo(id), asked: "", backups: [] };
  const [best, ...backups] = await search(input, 4);
  return best ? { ...best, asked: input, backups } : null;
}
