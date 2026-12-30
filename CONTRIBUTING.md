# Working on Yit

    npm install
    npm test                 # quick checks
    npm run test:features    # plays real songs silently
    npm run package          # builds yit.mcpb

## Releasing

Set the same version in `package.json`, `manifest.json` and `gemini-extension.json`, then publish a GitHub release tagged `v<version>`. The workflow tests it and attaches `yit.mcpb`. Then run `npm publish` to update npm.

## The usage counter

`counter/` is a Cloudflare Worker that keeps daily totals and checks the npm and GitHub download counts every six hours. Yit sends to the address in `statsUrl` in `package.json`; while that is empty, nothing is counted and nobody is asked.

    cd counter
    npx wrangler d1 create yit-counter                     # put the id it prints in wrangler.jsonc
    npx wrangler d1 execute yit-counter --remote --file schema.sql
    npx wrangler secret put STATS_PASSWORD
    npx wrangler deploy

The totals are at `/stats`: any user name, and that password. Setting `PUBLIC` to `yes` opens them to everyone, along with `/badge/hours`, `/badge/people` and `/badge/downloads` for README badges.
