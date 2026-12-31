// Song lookup by name. Fast path only: if YouTube changes this search, engine.js
// falls back to yt-dlp's own search, which gets fixed by self-update.

/** The same song often has many uploads, so compare the name, without "(Official Video)". */
export const songKey = (t) => (t || "").replace(/[([][^)\]]*[)\]]/g, " ").toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu)?.join(" ") || "";

export function videoId(input) {
  let u;
  try { u = new URL(String(input).trim()); } catch { return null; }
  const host = u.hostname.replace(/^(www|m|music)\./, "");
  let id = null;
  if (host === "youtu.be") id = u.pathname.slice(1).split("/")[0];
  else if (host === "youtube.com" || host === "youtube-nocookie.com")
    id = u.searchParams.get("v") || (u.pathname.match(/^\/(?:shorts|live|embed)\/([^/]+)/) || [])[1];
  return /^[\w-]{11}$/.test(id || "") ? id : null;
}

/** The id in a link to a YouTube playlist, or null. */
export function playlistId(input) {
  let u;
  try { u = new URL(String(input).trim()); } catch { return null; }
  if (!/^(www\.|m\.|music\.)?(youtube\.com|youtu\.be)$/.test(u.hostname)) return null;
  const id = u.searchParams.get("list") || "";
  return /^[\w-]{10,60}$/.test(id) ? id : null;
}

/** "playlist 100: top phonk songs" in a list of songs. A chat from before an update keeps the old description
 *  of play, without its playlist option, but it always has songs. */
export function playlistRequest(songs) {
  const hit = songs.map((s) => /^playlist\s*(\d{1,3})?\s*:\s*(\S.*)$/i.exec(s)).find(Boolean);
  return hit && { playlist: hit[2], count: Math.min(100, Math.max(1, Number(hit[1] || 50))), songs: songs.filter((s) => s !== hit[0]) };
}

/** Songs worth queueing from several playlists: the first playlist's first, then the others', each song once. */
export function pick(lists, count) {
  const out = [], names = new Set();
  for (const s of lists.flat()) {
    const name = songKey(s.title);
    if (!s.seconds || s.seconds < 60 || s.seconds > 900 || names.has(s.id) || (name && names.has(name))) continue; // removed, a short clip, or an hours-long mix
    names.add(s.id).add(name); out.push(s);
    if (out.length >= count) break;
  }
  return out;
}

export const songUrl = (id) => `https://www.youtube.com/watch?v=${id}`;

function* renderers(node) {
  if (!node || typeof node !== "object") return;
  if (node.videoRenderer) { yield node.videoRenderer; return; }
  for (const v of Object.values(node)) yield* renderers(v);
}

const seconds = (t) => (t ? t.split(":").reduce((a, n) => a * 60 + Number(n), 0) : 0);

const NOT_THE_SONG = ["cover", "karaoke", "reaction", "react", "reacts", "reacting", "first time hearing", "remix", "slowed", "reverb", "8d", "sped up", "nightcore",
  "instrumental", "live", "tutorial", "lesson", "hour", "hours", "jukebox", "trailer", "teaser", "promo", "status", "mashup",
  "performance", "performing", "concert", "audio launch", "unplugged", "bgm", "making of", "dance", "interview"];

/** Put the real song above covers, promos and hour-long loops, unless those were asked for. */
export function rank(query, songs) {
  const has = (text, w) => new RegExp(`\\b${w}\\b`, "i").test(text);
  const wantsLong = /\b(mix|hour|hours|playlist|jukebox|live|radio|album|full|study|sleep|focus)\b/i.test(query);
  const score = (s, i) => i
    + 3 * NOT_THE_SONG.filter((w) => has(s.title, w) && !has(query, w)).length
    + (!wantsLong && (s.seconds > 900 || !s.seconds) ? 5 : 0)
    + (s.seconds && s.seconds < 60 ? 5 : 0);
  return songs.map((s, i) => [score(s, i), s]).sort((a, b) => a[0] - b[0]).map(([, s]) => s);
}

export async function quickSearch(query) {
  const res = await fetch("https://www.youtube.com/youtubei/v1/search?prettyPrint=false", {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0" },
    body: JSON.stringify({ context: { client: { clientName: "WEB", clientVersion: "2.20250101.00.00", hl: "en" } }, query }),
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`YouTube search returned HTTP ${res.status}`);
  const songs = [], seen = new Set();
  for (const v of renderers(await res.json())) {
    if (!v.videoId || seen.has(v.videoId)) continue;
    seen.add(v.videoId);
    songs.push({
      id: v.videoId,
      title: (v.title?.runs || []).map((r) => r.text).join("") || v.videoId,
      channel: (v.ownerText?.runs?.[0]?.text || "").replace(/ - Topic$/, ""),
      seconds: seconds(v.lengthText?.simpleText),
    });
    if (songs.length >= 12) break;
  }
  if (!songs.length) throw new Error("YouTube search returned nothing readable");
  return songs;
}

export async function linkInfo(id) {
  try {
    const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(songUrl(id))}`,
      { signal: AbortSignal.timeout(8000) });
    if (r.ok) { const d = await r.json(); return { id, title: d.title, channel: d.author_name || "", seconds: 0 }; }
  } catch { /* it can still play without a title */ }
  return { id, title: id, channel: "", seconds: 0 };
}
