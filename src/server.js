import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { call, leave, start } from "./player.js";

const INSTRUCTIONS = `You are the user's DJ. Yit plays music on their computer in the background. There is no window: you are the only control they have.
- Named songs ("play Stay", "play these three"): play exactly those, with when="now", and nothing else. Never add songs of your own, and never bring back songs from earlier in the chat or an earlier queue unless they ask. The music stopping after the last one is right.
- "Add", "queue" or "after this": when="end", or "next" if they want it next.
- Vague asks ("play something", "I'm bored"): call taste, then play 10-15 songs you choose for them.
- Moods and activities (focus, gym, rainy night): call taste, then pick 10-15 real songs that fit. Mix artists they love with similar ones they may not know, in the languages they listen to.
- Many songs of a kind ("100 top phonk songs", "Tamil hits of the 90s", "a 5 hour gym queue"): call play with playlist set to a short YouTube search ("top phonk songs") and count. Yit takes that many real songs from the best matching playlists, up to 100, so you need no titles. If your play tool shows no playlist option, because this chat began before an update, send songs: ["playlist 100: top phonk songs"] instead: it does the same. Just do it: never refuse, ask first, or offer fewer.
- Many songs for them personally ("queue 100 songs I'd love"): call taste, then send up to 100 names in one play call. Names don't have to be exact, since Yit searches for them. If you can't think of enough, send the names you have together with a playlist that fits.
- Don't list a long queue in your reply. Say how many were added and what is playing.
- "More like this" / radio: call status, pick 10-15 similar songs, and play them with when="end".
- "Play my favorites": call taste and play the favorite urls.
- Reactions ("love this", "never again", "not this artist"): call rate so Yit learns.
- A bare "play", "resume" or "continue": call play without songs. It carries on where the music was, with the same queue. Never rebuild the queue to resume.
- Pause, skip, volume, loop, restart, stop: call control.
- Name songs as "Artist - Song". The first song takes about 10 seconds to start.
- Only say something is playing if state is "playing". If there is a problem or could_not_play, tell the user plainly.
- If a result has tell_user, pass on all of it once, in the user's language.
- Keep replies to a line or two.`;

const server = new McpServer({ name: "yit", title: "Yit Music", version: __VERSION__ }, { instructions: INSTRUCTIONS });

function tool(name, title, description, inputSchema, readOnlyHint) {
  server.registerTool(name, { title, description, inputSchema, annotations: { title, readOnlyHint, destructiveHint: false, openWorldHint: true } },
    async (args) => {
      try { return { content: [{ type: "text", text: JSON.stringify(await call(name, args)) }] }; }
      catch (e) { return { isError: true, content: [{ type: "text", text: e.message }] }; }
    });
}

tool("play", "Play music", "Play one or more songs in the background, or call it without songs to resume paused music with the same queue. Starts the first as soon as possible, queues the rest, and reports what is really playing. For many songs of a genre, mood, language or chart, up to 100, set playlist and count instead of naming songs.", {
  songs: z.array(z.string().max(300)).max(100).optional().describe('Each as "Artist - Song", or a YouTube link. If the user named songs, send only those: no extras, nothing from an earlier queue. Leave out to resume.'),
  playlist: z.string().max(300).optional().describe('Fill the queue with real songs from YouTube playlists: a short search like "top phonk songs", or a playlist link. Can be combined with songs, which come first.'),
  count: z.number().int().min(1).max(100).default(50).describe("How many songs to take with playlist"),
  when: z.enum(["now", "next", "end"]).default("now").describe("now replaces the queue; next plays after the current song; end adds to the queue"),
}, false);
tool("search", "Search songs", "Look up songs without playing them. Only needed when the user wants to choose; play finds songs by itself. Not for finding many songs or playlists: use play with playlist.",
  { query: z.string().min(1).max(300) }, true);
tool("control", "Control playback", "Pause, skip, volume, loop and so on. loop_one repeats the current song until another one is played. restart replays the current song; previous always goes to the song before. stop ends the music and clears the queue. stats_off and stats_on: whether Yit counts minutes listened, anonymously. updates_off and updates_on: whether Yit updates itself.", {
  action: z.enum(["pause", "resume", "next", "previous", "restart", "seek", "volume", "loop_one", "loop_all", "loop_off", "clear_queue", "stop", "stats_off", "stats_on", "updates_off", "updates_on"]),
  value: z.number().optional().describe("volume: 0-100. seek: seconds from the start."),
}, false);
tool("status", "What's playing", "The current song, position, queue, volume, loop setting, any problem, and which Yit version this is.", {}, true);
tool("rate", "Like or dislike", "Remember what the user thinks. Without song, it applies to the current song. dislike and block_artist also skip it and keep it out of future queues.", {
  rating: z.enum(["like", "dislike", "clear", "block_artist", "unblock_artist"]),
  song: z.string().max(300).optional().describe('Another song: "Artist - Song" or a link'),
  artist: z.string().max(200).optional().describe("Artist name for block_artist / unblock_artist"),
}, false);
tool("taste", "Music taste", "What the user likes: favorites, most played, usual songs at this time of day, recent plays, skips, and what to never play. Call before choosing music for them.", {}, true);

let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  setTimeout(() => process.exit(0), 4000).unref();
  try { await leave(); } finally { process.exit(0); }
}
for (const e of ["end", "close"]) process.stdin.on(e, close);
for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(s, close);
process.on("unhandledRejection", (e) => console.error("yit:", e));

start().catch((e) => console.error("yit:", e.message)); // don't make the AI app wait for setup
await server.connect(new StdioServerTransport());
