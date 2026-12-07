# Deploying the web app and the worker

The app has two parts. Neither one can move user funds.

- `app/`: static front end. Users sign every money action in their own wallet.
- `worker/`: a small Cloudflare Worker that holds two test-network keys:
  - `PLATFORM_KEY`: an approved platform, which opens deals and resolves disputes (the Escrow design requires a platform for this).
  - `ENS_KEY`: writes text records for names under `imshubs.eth`.

## One-time setup

1. Create a new wallet for the platform key and fund it with about 0.02 Sepolia ETH. Do not reuse your main wallet.
2. Approve it as a platform, from the contract owner's `.env`:
   `PLATFORM_ADDRESS=0x... npm run approve-platform:sepolia`
3. Seed the directory: `npm run seed:sepolia`, then `npm run ens:set`. Commit `deployments/sepolia-seeds.json`.
4. Deploy the worker:
   ```
   cd worker
   npm install
   npx wrangler login
   npx wrangler kv namespace create STORE      # paste the printed id into wrangler.toml (the demo's own id is already committed)
   npx wrangler secret put SEPOLIA_RPC_URL
   npx wrangler secret put PLATFORM_KEY
   npx wrangler secret put ENS_KEY
   ```
   Fill `PROFILE_ADDRESS`, `REPUTATION_ADDRESS` and `ESCROW_ADDRESS` in `wrangler.toml` (the command in the next step prints them), then `npx wrangler deploy`. It prints the worker URL.
5. Point the app at it: `WORKER_URL=https://<worker-url> npm run app:config`, commit `app/config.json`.
6. Publish `app/`: in Cloudflare Pages create a project from this repository with no build command and the output directory `app`.

## Checks

- `npm test`: contract and agent tests.
- `HH_CONFIG=hardhat.config.ts ./worker/test/run.sh`: the worker against a local chain.
- `node worker/test/serve.mjs` then `python3 worker/test/browser.py`: the full browser flow with a mock wallet.
