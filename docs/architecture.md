# Architecture

`Profile` and `Reputation` are the core. `Escrow` is the first use case built on them, and nothing in the core depends on it.

```
Platform --createEscrow--> Escrow --recordOutcome--> Reputation <--recordOutcome-- other reporters
                            ^  ^                         |
Buyer, seller --------------+  +-- Arbiter               +--> anyone can read
```

## Deal states

```
Created --accept--> Accepted --fund--> Funded --markDelivered--> Delivered --release or claim--> Completed
   |                   |                 |                           |
   +------cancel-------+                 +-- refund or reclaim       +-- raiseDispute --> Disputed
                |                                   |                                        |
            Cancelled                           Refunded                  arbiter rules, or even split
                                                                                             |
                                                                                         Resolved
```

While the contract holds the money (Funded, Delivered or Disputed), the buyer can always release and the seller can always refund.

## Design choices

- **The arbiter is fixed when a deal opens,** and can never be the platform. The platform's key sits on a server, so if it is stolen the thief can open unwanted offers but cannot settle anything.
- **Delivery is marked on-chain.** That lets the contract tell "nothing was delivered", which returns the full amount, from "the delivery is contested", which goes to the arbiter.
- **Only the buyer can dispute.** A seller does not need to: if the buyer does nothing, the seller collects.
- **A failed reputation write never blocks a payout.** The contract logs `ReputationSkipped` and pays anyway.
- **A payout that is refused is kept for later,** so a hostile wallet cannot block a deal.
- **`Reputation` has two kinds of reporter.** A platform reporter is tied to one platform. A protocol reporter, such as the escrow, serves every platform and takes the platform from the deal. The owner should only approve audited contracts as protocol reporters.
- **Ownership can be transferred in two steps but not given up,** because nobody could then approve or remove anyone.

## App, server and names

| Part | What it does |
| --- | --- |
| `app/` | Static web app. Reads the chain directly, and every money action is signed in the user's wallet |
| `app/move.html` | The "See it move" demo: two sample platforms that share only the practice record |
| `worker/` | Cloudflare Worker. Opens deals, stores readable terms and delivery notes, writes ENS records, and adds the demo's practice results |
| ENS | `username.imshubs.eth` resolves to the member's wallet and lists the contracts in use |

**Who can open a deal.** The platform opens every deal on-chain, but either side can write the offer and signs it. The contract still needs a yes from both: the seller accepts, and the buyer pays.

**What the terms fingerprint covers.** The item, quantity, days, what counts as done, the proof needed, revisions, who wrote the offer, the deal it replaces, and the fingerprint of the platform policy. Changing any of them gives a different hash.

**Practice results** go to a second deployment of `Reputation`. The server's wallet can write there for both sample platforms. It has no reporting right on the real registry. A visitor's practice wallet signs to allow each result, and the server checks that signature. The contract does not check it.

**A jury as the arbiter.** `contracts/arbitration/KlerosArbiter.sol` can be named as a platform's arbiter. It passes a Kleros jury's ruling to `Escrow`, which does not change. See [jury.md](jury.md).

**If a part fails:**

| Part | What the app does |
| --- | --- |
| Server | Lists deals from the chain and uses the copy of the terms kept in the browser. New deals wait |
| Server storage | Either side's copy can be put back, because the server accepts only text that matches the on-chain hash |
| ENS | Finds members through the Profile contract |
| A network endpoint | The app and the server both move to the next one |

Requests signed for the server expire after 10 minutes and work once. The server has a limit per wallet and a daily limit for everyone, and `/status` shows whether its wallets are running low.
