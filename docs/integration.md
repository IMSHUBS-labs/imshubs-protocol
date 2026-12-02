# Integrating a platform

This guide is for a marketplace or trade platform that wants to offer portable reputation and escrow to its users.

## 1. Get approved

Reputation is only recorded against approved platforms. The registry owner calls:

```solidity
reputation.approvePlatform(platformAddress, "Your Platform Name");
```

`platformAddress` is the address your backend or contract uses to open deals. It is also the address that resolves disputes on those deals.

## 2. Open a deal

When a buyer and seller agree, your platform opens the escrow:

```ts
const escrowId = await escrow
  .connect(platform)
  .createEscrow(buyer, seller, amountInWei, termsHash, releaseWindowSeconds);
```

- `termsHash` is a hash of the agreed terms (order details, delivery, price). Keep the full terms off-chain.
- `releaseWindowSeconds` is how long the buyer has, after funding, to release or dispute. Minimum one hour.

## 3. The buyer funds, then releases

```ts
await escrow.connect(buyer).fundEscrow(escrowId, { value: amountInWei });
// ...once the buyer is satisfied
await escrow.connect(buyer).release(escrowId);
```

Funds are held by the escrow contract. Your platform never holds them.

## 4. Handle disputes

Either side can raise a dispute with `raiseDispute(escrowId, reason)`. Your platform reviews it and calls:

```ts
await escrow.connect(platform).resolveDispute(escrowId, winnerAddress);
```

If your platform does not resolve within the resolution window, either side can trigger an even split with `claimExpiredDispute`.

## 5. Read reputation

Reputation can be read for any address, including users who have never traded on your platform.

```ts
const score = await reputation.getReputation(user);                       // portable score
const onYours = await reputation.getPlatformReputation(user, platform);   // earned on one platform
const outcomes = await reputation.getOutcomeCount(user);                  // number of recorded outcomes
```

From a contract, use the interface:

```solidity
import {IReputation} from "./interfaces/IReputation.sol";

uint256 score = IReputation(reputationAddress).getReputation(user);
```

## Things to know

- A new user has a score of zero. Decide in your own product what that means, for example a limit on deal size until a user has some history.
- Scores from other platforms are a signal, not a guarantee. The per-platform score lets you weigh where a reputation was earned.
- The contracts are unaudited and currently intended for testnet use.
