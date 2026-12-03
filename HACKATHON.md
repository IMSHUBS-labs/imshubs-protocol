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
| Agents | Buyer and seller agent scripts that settle deals through Escrow, with a test | Done locally, Sepolia run pending |
| ENS | Agent subnames with the reputation score in text records | Planned |
| Lookup | Resolve an ENS name, read the on-chain reputation | Planned |
| Demo | A small page that shows the full loop | Planned |

AI assistance is documented in [AI_USAGE.md](AI_USAGE.md).
