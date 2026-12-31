# Privacy

Yit has no accounts, no ads and no tracking of what you listen to.

## What stays on your computer

Your likes, dislikes, history and searches are saved in the `.yit` folder in your user folder. Your AI app reads a summary of them when it picks songs for you.

## What Yit counts

From version 4.2.0, Yit counts how many people use it and for how many minutes. Yit tells you before anything is sent. At most once an hour, while you listen, it sends the message below. If one doesn't arrive, Yit tries again sooner.

| Sent | Example |
|---|---|
| Whole minutes listened since the last message | `12` |
| Yit's version | `4.2.0` |
| How it was installed | `npm`, `mcpb` or `other` |
| Whether this is the first message from this computer | `false` |
| Whether this is the first message this month | `true` |

That is everything. Songs, searches, your name and your location are never sent, and there is no ID that could link two messages to the same person.

The counter runs on Cloudflare and only keeps daily totals. As with any website, Cloudflare sees your IP address when a message arrives. The counter uses it for a moment to block floods of messages, and never saves it. The code is in [counter/worker.js](counter/worker.js) and [src/stats.js](src/stats.js).

## Turning it off

Tell your AI **"turn off Yit stats"**. Minutes that were not sent yet are deleted. To keep it off from the start, set the environment variable `YIT_STATS=off` or `DO_NOT_TRACK=1`.

## Other websites Yit talks to

- **YouTube**, to find and play songs. YouTube sees your IP address and what you play, as it does when you visit it.
- **GitHub**, to download and update its audio tools.
- **npm**, to look for a new version of Yit once a day and download it. Nothing about you is sent, but npm sees your IP address, as any website does. "Turn off Yit updates" stops this, or set the environment variable `YIT_UPDATE=off`.

Questions? [Open an issue](https://github.com/VijayarajParamasivam/yit/issues).
