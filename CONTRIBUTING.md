# Working on Yit

    npm install
    npm test                 # quick checks
    npm run test:features    # plays real songs silently
    npm run package          # builds yit.mcpb

## Releasing

Set the same version in `package.json`, `manifest.json` and `gemini-extension.json`, then publish a GitHub release tagged `v<version>`. The workflow tests it and attaches `yit.mcpb`. Then run `npm publish` to update npm.

**`npm publish` reaches everyone.** Since 4.3.1, installs from `yit.mcpb` download the newest npm version by themselves within about a day, so try the release's `yit.mcpb` first. A version that can't start is dropped, but one that starts and then misbehaves stays until a newer one is published.

## The usage counter

`counter/` is a Cloudflare Worker that keeps daily totals and checks the npm and GitHub download counts every hour. Yit sends to the address in `statsUrl` in `package.json`; while that is empty, nothing is counted and nobody is asked.

    cd counter
    npx wrangler d1 create yit-counter                     # put the id it prints in wrangler.jsonc
    npx wrangler d1 execute yit-counter --remote --file schema.sql
    npx wrangler secret put STATS_PASSWORD
    npx wrangler deploy
    cd address
    npx wrangler pages project create yit-counter --production-branch master --force   # first time only
    npx wrangler pages deploy --branch master

`address/` gives it the public address yit-counter.pages.dev. Every installed Yit uses the address it was built with, so don't change it.

The totals are at <https://yit-counter.pages.dev/stats>: any user name, and that password. Setting `PUBLIC` to `yes` opens them to everyone, along with `/badge/hours`, `/badge/people` and `/badge/downloads` for README badges.
