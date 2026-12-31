# Yit Music

Ask your AI for a song and it plays. No window, no terminal, nothing else to open.

> "Play something for a night drive" · "Skip" · "Louder" · "Never play this again" · "Stop"

**100 songs. One prompt.** Say "queue 100 songs I'd love" and your queue is full in seconds. Yit remembers what you love and what you skip, so Claude picks songs you'll actually like.

## What you need

- A PC with Windows 10 or 11 (64-bit, Intel or AMD). Tested on Windows 11.
- An internet connection.
- About 300 MB of free space for the audio tools. Yit downloads and updates them by itself.
- [Claude Desktop](https://claude.ai/download), signed in to your Claude account. You don't need Node.js, Python or a YouTube account.

Yit runs on your computer, so it doesn't work on the Claude website or in the phone app.

## Install in Claude Desktop

1. Download [yit.mcpb](https://github.com/VijayarajParamasivam/yit/releases/latest/download/yit.mcpb).
2. In Claude, open **Settings > Desktop app** and press **Manage** next to Extensions. In older versions, open **Settings > Extensions**.
3. Click **Advanced settings**, then **Install Extension…**, and choose the file you downloaded.
4. Press **Install**.

On some PCs you can also just double-click the file. You only install Yit once: after that, it updates itself.

## Play your first song

1. Open a new chat in Claude Desktop.
2. Type **"play Shape of You"**.
3. If Claude asks to use Yit, allow it.
4. Wait a moment the first time. Yit downloads about 135 MB of audio tools (yt-dlp, mpv, Deno) from their official GitHub releases into `.yit` in your user folder, and checks each one before use. The song then starts by itself.

Then just talk to it:

| Say | What happens |
|---|---|
| "Play something for a night drive" | Claude picks the songs |
| "Add Closer and Despacito to the queue" | They play after the current songs |
| "Queue 100 songs I'd love" | Claude fills the queue with your kind of music |
| "Queue 100 top phonk songs" | A full queue in one go, from YouTube playlists |
| "Pause", "play", "skip", "louder" | Just that. "Play" carries on where it stopped |
| "Loop this song" | It repeats until you play or skip to another song |
| "I love this" / "Never play this again" | Yit remembers |
| "Stop" | The music ends |

You can also use the play/pause, next and previous buttons on your keyboard or earbuds.

**Tip:** keep one chat just for music. Your other chats stay free for work, and they all control the same player.

## Use it in Claude Code or another app

This way needs [Node.js](https://nodejs.org) 18 or newer. For Claude Code, run this once, then start a new session:

    claude mcp add yit -s user -- npx -y yit-mcp

For any other app that runs local MCP servers, set the command to `npx` with the arguments `-y yit-mcp` ([npm](https://www.npmjs.com/package/yit-mcp)). Gemini CLI should work this way too, but is untested.

## If something goes wrong

- **Claude doesn't use Yit:** check that Yit Music is turned on in Claude's extension settings, then open a new chat.
- **No sound:** check the volume and which sound output Windows is using, then say "play".
- **A button controls something else:** Windows may send it to another player, such as a browser video. Close that one and try again.
- **An update changed nothing:** quit Claude completely (right-click its icon near the clock and choose Quit), then open it again.
- **Still stuck?** [Open an issue](https://github.com/VijayarajParamasivam/yit/issues) and say what Claude told you.

## Good to know

- The first song takes about 5 to 15 seconds to start. The next ones are prepared early and start almost at once.
- Like YouTube Music, the previous button replays the song once it is 3 seconds in, and goes back before that.
- Music stops when you quit the AI app.
- Likes and history stay on your computer, in `.yit/music.json`.
- Yit counts how many people use it and for how many minutes, without knowing who you are or what you play. It tells you first, and "turn off Yit stats" stops it. See [Privacy](PRIVACY.md).
- From version 4.3.1, Yit updates itself. It looks for a new version once a day, and that version starts the next time you quit Claude completely and open it again. Claude's settings may keep showing the version you installed, so ask "which Yit version is this?" instead. "Turn off Yit updates" stops it.
- If YouTube changes and songs stop playing, Yit updates yt-dlp and tries again by itself.
- Windows is tested. macOS and Linux are untested and need `yt-dlp`, `deno` and `mpv` installed first.
- Yit is not affiliated with YouTube. Playing YouTube audio this way isn't permitted by YouTube's terms; how you use it is your responsibility.

## The old Python version

Yit 3 and earlier (`yit-player` on PyPI) is no longer maintained. Its last code is [in the history](https://github.com/VijayarajParamasivam/yit/tree/5d48593).

GPL-3.0-or-later
