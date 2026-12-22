# Agentic Markets (ETHGlobal, December 2026)

IMSHUBS entered the Continuity track. This file separates what existed before the hackathon from what was added during it.

## Before: `v0.1-baseline`

The tag `v0.1-baseline` (commit `095f6b5`, December 3, 2026, before kickoff) contains:

- `Profile`, `Reputation` and `Escrow` contracts
- 48 passing tests with 100% line coverage
- A local demo script and architecture and integration docs
- No public testnet deployment

## Added during the hackathon

Everything below was committed after the tag. See `git log v0.1-baseline..HEAD`.

| Area | What was added | Status |
| --- | --- | --- |
| Network | Ethereum Sepolia config and deploy script | Done |
| Agents | Buyer and seller agents. The buyer checks each delivery against the agreed terms, then releases or disputes. Tested | Run on Sepolia |
| ENS | Agent names buyer and seller under imshubs.eth with text records for address and contracts | Records written on Sepolia |
| Lookup | Resolve an ENS name, then read live reputation from the contract in its records | Verified on Sepolia |
| Demo | Web app: wallet sign-up, ENS names, seller directory, escrow with the buyer agent's recommendation, all signed in the user's wallet | Deployed on Cloudflare Pages and verified live on Sepolia: profile, name claim, deal, dispute, QR connection, search |
| Server | Cloudflare Worker that opens deals and settles disputes with a platform key and writes ENS records. It never holds user funds | Deployed on Cloudflare Workers and verified live through the app |

AI assistance is documented in [AI_USAGE.md](AI_USAGE.md).
