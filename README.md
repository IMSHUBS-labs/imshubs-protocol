# IMSHUBS Protocol

**Independent Market System Hubs.** An open trust layer for commerce: a profile and a track record that belong to the user, with non-custodial escrow as the first way to earn one.

Reputation is stuck inside each platform. Someone who spent years earning a good record starts again at zero on the next platform, and the history stays in a company's database. IMSHUBS is not a marketplace. It is open source infrastructure that platforms can plug into, so the record moves with the person.

**Status:** version 0.2, on a test network. **Not audited. Do not use with real funds.**

## What makes the record worth reading

Ratings and reviews record opinions. IMSHUBS records what happened to deals that both sides agreed to and that were actually funded:

- **Nobody is recorded without agreeing.** A seller accepts a deal before the buyer can pay.
- **Losses stay visible.** The record keeps completed deals, disputes won and lost, missed deliveries, value, and the number of different partners. The score is only a summary.
- **Reporters say what happened, not how many points it is worth.** Each one can write only for its own platform.
- **The same two wallets cannot keep raising each other's score.** Only their first three outcomes add points, and the record shows how few partners were involved.

## How a deal works

| Step | Who | What happens |
| --- | --- | --- |
| 1. Open | Platform | Names the buyer, seller, amount, terms and arbiter |
| 2. Accept | Seller | Agrees to the terms and the arbiter |
| 3. Fund | Buyer | The contract holds the money |
| 4. Deliver | Seller | Marks it delivered, with a hash of what was delivered |
| 5. Release | Buyer | The seller is paid and both records grow |

**When something goes wrong:**

| Situation | What happens |
| --- | --- |
| Nobody accepts or pays within 7 days | The offer expires and anyone can clear it |
| The seller misses the delivery date | The buyer takes back the full amount, and it counts against the seller |
| Both agree to stop, or the seller cannot deliver | The seller refunds the buyer |
| The buyer goes quiet after delivery | The seller collects when the checking time ends |
| The buyer disputes the delivery | The seller has 1 day to answer, then the arbiter rules |
| The arbiter does not rule within 3 more days | Either side can split the money evenly |

## Contracts

| Contract | What it does |
| --- | --- |
| [`Reputation`](contracts/Reputation.sol) | The track record and score for each address, overall and per platform |
| [`Escrow`](contracts/Escrow.sol) | Holds the money for a deal. The platform that opens a deal never holds it and cannot rule on it |
| [`Profile`](contracts/Profile.sol) | A unique username and a pointer to off-chain profile data |

The addresses in use are in [deployments/sepolia.json](deployments/sepolia.json).

## Try it

Live app on the Sepolia test network: https://imshubs-app.pages.dev

1. **No wallet:** open Discover and search for `tunde`. The record is read live from the chain. Members marked "demo account" were set up by us.
2. **A full deal, two test wallets:** create a profile in each, open a deal from one, accept it from the other, then fund, deliver and release. Free test ETH comes from the [Google](https://cloud.google.com/application/web3/faucet/ethereum/sepolia) or [Alchemy](https://www.alchemy.com/faucets/ethereum-sepolia) faucet. Never use a wallet that holds real funds.

On your own machine, with Node 22:

```bash
npm ci
npm test        # contracts, shared code and agents
npm run demo    # a deal on one platform, the record read from another
```

## Build with it

Reading a record needs no approval. Reporting outcomes and opening escrow deals do. See [docs/integration.md](docs/integration.md).

We are starting with **digital work and tasks between agents**, because a delivered file or result can be checked by its hash. Physical goods need outside proof of delivery, which is not built. No outside company has integrated yet.

## Who you have to trust

- **The registry owner** decides which platforms and reporters are approved. Today that is one wallet.
- **The arbiter** named on a deal decides a disputed delivery. Both sides see who it is before they commit, and changing a platform's arbiter does not affect deals already open.
- **The server** opens deals and stores the readable terms. It cannot accept, fund, release, refund or rule. If it stops, deals already open can still be finished from the app.

## Known limits

- One person can still use many wallets. The rules above make a false record slower and easier to spot, not impossible.
- A hash proves which file was delivered, not that it was good.
- A seller can refund a buyer just before losing a dispute. The buyer is made whole, and no loss is recorded.
- Terms and dispute statements are public. Do not put private details in them.
- A lost wallet means a lost record. There is no recovery yet.
- The escrow holds ETH only, so its value can move during a deal.
- `username.imshubs.eth` names are records we issue, not tokens the member owns.

## How it relates to other standards

[ERC-8004](https://eips.ethereum.org/EIPS/eip-8004) gives AI agents an identity and a place for feedback, and leaves payments out. The [Ethereum Attestation Service](https://attest.org) lets anyone publish a signed claim. IMSHUBS produces something both could carry: the outcome of a deal that was funded and settled. Publishing outcomes to them is on the roadmap. It is not built.

## Roadmap

**Next:** an outside review of the contracts, a first outside platform on the test network, and a small package for integrators.

**Before real money:** an independent audit, stable-value tokens, a multisig as registry owner, a panel of arbiters, and published rules for approving platforms.

**Later:** richer history off-chain linked by `contextHash`, publishing outcomes to ERC-8004 and attestation services, and wallet recovery.

IMSHUBS charges no fee, and the contracts have no fee logic. How the server's costs would be paid on a real network is still open.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md), and [SECURITY.md](SECURITY.md) for anything sensitive. Talk to us on [Discord](https://discord.gg/UQkSV7xhTT). The project's hackathon record and its AI usage are in [docs/history](docs/history).

## License

MIT. See [LICENSE](LICENSE).
