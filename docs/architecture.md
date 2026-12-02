# Architecture

## Overview

IMSHUBS is three small contracts and an integration surface. Reputation belongs to a user's address, escrow holds funds without a platform ever touching them, and every settled deal feeds the shared reputation registry.

```
 Platform (approved) ---- createEscrow ----> Escrow ---- recordOutcome ----> Reputation
                                               ^                                  ^
 Buyer ---- fundEscrow / release / dispute ----+          Any platform ---- reads score
 Seller ---- claim / dispute ------------------+
```

## Contracts

### Profile

One profile per address. Stores a unique username (3 to 32 bytes) and a profile URI pointing to off-chain data (IPFS or Arweave).

- `createProfile(username, profileURI)`
- `updateProfile(newProfileURI)`
- `getProfile(user)`, `hasProfile(user)`, `ownerOfUsername(username)`

### Reputation

Stores, per user:

- a portable score across all platforms,
- a score earned on each platform,
- a count of recorded outcomes.

Scores never go below zero.

Access control:

- The owner (two-step transfer) approves and removes platforms and authorises reporters.
- Only an authorised reporter, normally the Escrow contract, can call `recordOutcome`.
- A write is accepted only for an approved platform.

Every write emits `ReputationUpdated(user, platform, delta, contextHash, newScore)`. The `contextHash` is the hash of the deal terms. A future indexer can use it to attach richer off-chain history without extra gas on-chain.

### Escrow

Native ETH escrow. States: `Created`, `Funded`, `Completed`, `Disputed`, `Resolved`, `Cancelled`.

| Function | Who | Effect |
| --- | --- | --- |
| `createEscrow` | approved platform | Opens a deal for a buyer and seller. |
| `fundEscrow` | buyer | Deposits the exact amount and starts the release clock. |
| `cancel` | buyer or platform | Cancels an unfunded deal. |
| `release` | buyer | Pays the seller. Both sides gain reputation. |
| `claimAfterDeadline` | seller | Collects if the buyer neither released nor disputed in time. |
| `raiseDispute` | buyer (before the deadline) or seller | Moves the deal to `Disputed`. |
| `resolveDispute` | the deal's platform | Pays the winner. Winner gains, loser loses reputation. |
| `claimExpiredDispute` | buyer or seller | If the platform never resolves, splits funds evenly. No reputation change. |
| `withdraw` | any address | Collects payouts that could not be pushed. |

Reputation changes: +10 each for a completed deal, +5 for winning a dispute, -20 for losing one.

## Trust assumptions

- The registry owner chooses which platforms are approved.
- The platform that opens a deal also resolves its disputes. Users who do not trust a platform's judgement can see the platform's name on every reputation record and weigh it accordingly.
- A failure in the reputation registry never blocks a payout. If recording reputation fails, the funds still move.
- The contracts are unaudited.

## Planned

- Token (ERC-20) escrow.
- Off-chain reputation history (Arweave) built from `contextHash`.
- Decay of old scores for inactive users.
- Stake or other protections against fake accounts.
- Multi-chain reputation.
