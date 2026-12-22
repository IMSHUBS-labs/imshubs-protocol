# Deploying

The contracts, app, server and names are released together, because they depend on each other.

## You need

- **Owner wallet:** deploys, and approves platforms. Put its key in `.env` as `DEPLOYER_PRIVATE_KEY`.
- **Platform wallet:** a new wallet for the server, with about 0.05 Sepolia ETH.
- **Arbiter wallet:** belongs to the person who will rule on disputes. A different wallet from the other two. Its key never goes in this project.
- `SEPOLIA_RPC_URL` and `ETHERSCAN_API_KEY` in `.env`.

Check the settings in `deployments/parameters.json` first. They cannot be changed after deployment.

## Steps

1. **Test:** `npm ci && npm test && npm run test:server`
2. **Deploy the contracts:** `npm run deploy:sepolia`
3. **Verify the source,** using the addresses it prints:
   ```bash
   npx hardhat verify --network sepolia PROFILE
   npx hardhat verify --network sepolia REPUTATION OWNER
   npx hardhat verify --network sepolia ESCROW REPUTATION 1000000000000000 86400 259200
   ```
4. **Approve the platform and name its arbiter:** `PLATFORM_ADDRESS=0x... ARBITER_ADDRESS=0x... npm run approve-platform:sepolia`
5. **Create the demo accounts:** `ARBITER_ADDRESS=0x... npm run seed:sepolia`
6. **Names:** register the parent name on the current ENS Sepolia deployment with the owner wallet, then run `npm run ens:set`. Check one with `npm run ens:lookup -- tunde.imshubs.eth`.
7. **Update the settings:** `npm run app:config`. It writes the new addresses into `app/config.json` and `worker/wrangler.toml`.
8. **Server:**
   ```bash
   cd worker && npm install
   npx wrangler secret put PLATFORM_KEY     # the platform wallet
   npx wrangler secret put ENS_KEY          # the wallet that owns the parent name
   npx wrangler secret put SEPOLIA_RPC_URL  # one or more, separated by commas
   npx wrangler deploy && cd ..
   ```
9. **App:** `npx wrangler pages deploy app --project-name imshubs-app --branch main`
10. **Check it live:** `/status` on the server shows both wallets with `"low": false`. Then run one full deal and one dispute with test wallets.
11. **Commit** `deployments/`, `app/config.json` and `worker/wrangler.toml`.

Old deals and profiles stay on the old contracts. Members create their profile again on the new ones.

## If ENS resets its test network

Register the parent name again and repeat steps 6 and 8. The app finds members through the Profile contract until then.

## If the platform key is stolen

1. As the owner, call `removePlatform` with the old address. New deals stop at once, and open deals still settle.
2. Approve a new platform wallet (step 4) and replace `PLATFORM_KEY` (step 8).

The thief cannot settle disputes or reach any money held by the escrow.
