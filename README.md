# Yit Music

Ask your AI for a song and it plays. No window, no terminal, nothing else to open.

> "Play something for a night drive" · "Skip" · "Louder" · "Never play this again" · "Stop"

## Install

**Claude Desktop (Windows):** download `yit.mcpb` from the [latest release](https://github.com/VijayarajParamasivam/yit/releases/latest), double-click it and press Install.

**Claude Code** (needs [Node.js](https://nodejs.org) 18 or newer), from [npm](https://www.npmjs.com/package/yit-mcp):

    claude mcp add yit -s user -- npx -y yit-mcp

**Any other app that runs local MCP servers:** set the command to `npx` with the arguments `-y yit-mcp`. Gemini CLI should work this way too, but is untested.

Then just ask for a song.

The first start downloads about 135 MB of audio tools (yt-dlp, mpv, Deno) from their official GitHub releases into `.yit` in your user folder. Each download is checked before use.

## Good to know

- The first song takes about 5 to 15 seconds to start. The next ones are prepared early and start almost at once.
- The play/pause, next and previous buttons on your keyboard or earbuds work too (tested on Windows). Like YouTube Music, previous replays the song once it is 3 seconds in, and goes back before that.
- Paused? Just say "play" and it carries on where it stopped, with the same queue.
- Say "loop this song" to repeat it. The loop ends when you play or skip to another song.
- Music stops when you quit the AI app.
- Likes and history stay on your computer, in `.yit/music.json`.
- If YouTube changes and songs stop playing, Yit updates yt-dlp and tries again by itself.
- Windows is tested. macOS and Linux are untested and need `yt-dlp`, `deno` and `mpv` installed first.
- Yit is not affiliated with YouTube. Playing YouTube audio this way isn't permitted by YouTube's terms; how you use it is your responsibility.

## Develop

    npm install
    npm test                 # quick checks
    npm run test:features    # plays real songs silently
    npm run package          # builds yit.mcpb

To release: set the same version in `package.json`, `manifest.json` and `gemini-extension.json`, then publish a GitHub release tagged `v<version>`. The workflow tests it and attaches `yit.mcpb`. Then run `npm publish` to update npm.

## The old Python version

Yit 3 and earlier (`yit-player` on PyPI) is no longer maintained. Its last code is [in the history](https://github.com/VijayarajParamasivam/yit/tree/5d48593).

GPL-3.0-or-later
