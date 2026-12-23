# IMSHUBS Protocol

**Independent Market System Hubs.** A safe, portable profile and reputation that belong to the person who earned them. Businesses can plug into it, and developers can build on it.

Reputation is stuck inside each platform. Someone who spent years earning a good record starts again at zero on the next platform, and the history stays in a company's database. IMSHUBS keeps the profile and the record on a public network, tied to the person's own wallet, so they move with the person.

| For | What it gives |
| --- | --- |
| **People** | One profile and one track record they carry anywhere. No platform can delete it or keep it |
| **Businesses** | A way to check someone's record before trusting them, and to add outcomes from their own system |
| **Developers** | Open contracts and code (MIT) to build on. Reading a record needs no approval |

IMSHUBS is not a marketplace. Escrow deals are the **first use case**: a safe way to earn a record from day one. The profile and reputation work without it, and other reporters can be added.

**Status:** version 0.2.1, on a test network. **Not audited. Do not use with real funds.**

## What makes the record worth reading

Ratings and reviews record opinions. IMSHUBS records what happened to deals that both sides agreed to and that were actually funded:

- **In escrow deals, nobody is recorded without agreeing.** The seller accepts a deal before the buyer can pay.
- **Losses stay visible.** The record keeps completed deals, disputes won and lost, missed deliveries, value, and the number of different partners. The score is only a summary.
- **Reporters say what happened, not how many points it is worth.** Each one can write only for its own platform.
- **The same two wallets cannot keep raising each other's score.** Only their first three outcomes add points, and the record shows how few partners were involved.

## The core and what sits on it

| Contract | Role |
| --- | --- |
| [`Profile`](contracts/Profile.sol) | **Core.** A unique username and a pointer to profile details. Only its owner can create it or change the details |
| [`Reputation`](contracts/Reputation.sol) | **Core.** The track record and score for each address, overall and per platform |
| [`Escrow`](contracts/Escrow.sol) | **First use case.** Holds the money for a deal and reports the result. The platform that opens a deal never holds the money and cannot rule on it |

People control their profile. They cannot edit their record, and neither can any platform, because a record its owner could change would be worth nothing to anyone reading it.

The addresses in use are in [deployments/sepolia.json](deployments/sepolia.json).

## First use case: escrow deals

| Step | Who | What happens |
| --- | --- | --- |
| 1. Offer | Buyer or seller | Writes and signs the terms. The platform opens the deal and names the arbiter |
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

## Try it

Live app on the Sepolia test network: https://imshubs-app.pages.dev

1. **See it move, no wallet:** finish a job on sample Platform A, then open sample Platform B. It already knows your record. Results are real test transactions, kept in a separate practice record.
2. **Look someone up, no wallet:** open Discover and search for `tunde`. The record is read live from the chain. Members marked "demo account" were set up by us.
3. **A full deal, two test wallets:** create a profile in each. Either side can write the offer. The seller accepts, the buyer pays, then deliver and release. Free test ETH comes from the [Google](https://cloud.google.com/application/web3/faucet/ethereum/sepolia) or [Alchemy](https://www.alchemy.com/faucets/ethereum-sepolia) faucet. Never use a wallet that holds real funds.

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
- Disputes on the test network are ruled by one named arbiter. A Kleros jury works in local tests (see [docs/jury.md](docs/jury.md)) and has not run on a public network.
- An approved reporter can write to a record without that person's permission. Escrow deals are different: both sides agree first.
- The escrow holds ETH only, so its value can move during a deal.
- `username.imshubs.eth` names are records we issue, not tokens the member owns.

## How it relates to other standards

[ERC-8004](https://eips.ethereum.org/EIPS/eip-8004) gives AI agents an identity and a place for feedback, and leaves payments out. The [Ethereum Attestation Service](https://attest.org) lets anyone publish a signed claim. IMSHUBS produces something both could carry: the outcome of a deal that was funded and settled. Publishing outcomes to them is on the roadmap. It is not built.

## Roadmap

**Next:** profile recovery with guardians, permission from the user before any platform can report, an outside jury for disputes on a test network, a kit for developers and people building with AI tools, an outside review of the contracts, and a first outside platform.

**Before real money:** an independent audit, stable-value tokens, a multisig as registry owner, a panel of arbiters, published rules for approving platforms, and reviewed terms of use.

**Later:** permanent copies of policies and history on Arweave, records people can keep private, signed records from banks and similar institutions, publishing outcomes to ERC-8004 and attestation services, and governance by members.

IMSHUBS charges no fee, and the contracts have no fee logic. How the server's costs would be paid on a real network is still open.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md), and [SECURITY.md](SECURITY.md) for anything sensitive. Talk to us on [Discord](https://discord.gg/UQkSV7xhTT). The project's hackathon record and its AI usage are in [docs/history](docs/history).

## License

MIT. See [LICENSE](LICENSE).
