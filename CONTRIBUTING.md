# Working on Yit

    npm install
    npm test                 # quick checks
    npm run test:features    # plays real songs silently
    npm run package          # builds yit.mcpb

## Releasing

Set the same version in `package.json`, `manifest.json` and `gemini-extension.json`, then publish a GitHub release tagged `v<version>`. The workflow tests it and attaches `yit.mcpb`. Then run `npm publish` to update npm.
