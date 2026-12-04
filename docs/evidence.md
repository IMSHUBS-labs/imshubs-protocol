# Evidence

What has been built, how it was tested, and where to check it yourself. Everything on Sepolia can be verified on Etherscan without trusting this repository.

## Deployed on Sepolia

| Part | Address or link |
| --- | --- |
| `Profile` | [0x7BA8da161947C7352f79CCb74b7d1A5A5f4c7067](https://sepolia.etherscan.io/address/0x7BA8da161947C7352f79CCb74b7d1A5A5f4c7067) |
| `Reputation` | [0x60523056074eB675eE02C204983Df84f5853bC5E](https://sepolia.etherscan.io/address/0x60523056074eB675eE02C204983Df84f5853bC5E) |
| `Escrow` | [0xC1fcEbc1614dB3f9bCD564521c4C2Bd5B9C6995b](https://sepolia.etherscan.io/address/0xC1fcEbc1614dB3f9bCD564521c4C2Bd5B9C6995b) |
| ENS parent | `imshubs.eth` on Sepolia, with member names such as `tunde.imshubs.eth`, `ngozi.imshubs.eth`, `kemi.imshubs.eth` and `israel.imshubs.eth` |
| Web app | https://imshubs-app.pages.dev |
| Server | https://imshubs-worker.hotechy2020.workers.dev/health |

Each `Escrow` and `Reputation` event on Etherscan (`EscrowCreated`, `ReputationUpdated` and others) is a record of a real test deal or outcome.

## Automated tests

| Suite | What it covers | Result |
| --- | --- | --- |
| Contracts (`npm test`) | Profile, Reputation and Escrow: creating, funding, cancelling, releasing, claiming after the deadline, disputes and their resolution, the even split when a platform never resolves, hostile recipients that refuse ETH, the zero floor on scores, owner and reporter permissions, and a second reporter (not the escrow) adding to the same portable score | 57 passing |
| Agents (`test/Agents.test.ts`, part of the above) | The rule-based buyer agent: release on a matching delivery, dispute on a short, late, wrong or missing delivery | Included above |
| Server end to end (`worker/test/run.sh`) | The Worker against a local chain: open a deal, store a delivery, agent recommendation, dispute resolution, the name index, refusal of oversized deals, wrong signers and out-of-order resolution | All checks pass |
| Browser end to end (`worker/test/browser.py`) | The real web app in a browser with a test wallet: connect, the confirmation dialog before each action (what happens, what it costs, who pays), create profiles, open, fund, deliver, the agent check, release, the outcome in the reputation history, the live seller check (verified, not verified, not found), the release and dispute deadlines, collecting after the deadline and claiming the even split after an unsettled dispute (with the test chain's clock moved forward), disconnect, partial name search | All steps pass, no console errors |

Line coverage of the contracts was 100% at the `v0.1-baseline` tag.

## Live checks on Sepolia

Done by the project owner in a real wallet, on the deployed app, on 4 December 2026:

- Name lookup and the member directory read live scores and ENS records
- Profile created from a wallet, and `israel.imshubs.eth` claimed, with its ENS records written on Sepolia
- A full deal: opened, funded, delivered, checked by the buyer agent, released, with the seller's score rising
- The dispute path
- Wallet connection by QR code from a laptop with no browser wallet
- Search by part of a name

## Limits

See the "Design notes and limits" section of the [README](../README.md). In short: the contracts are unaudited and on a test network, the platform list is owner-managed, the server holds a platform key and an ENS key (neither can move user funds), and names under `imshubs.eth` are issued records rather than tokens.
