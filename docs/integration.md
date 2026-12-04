# Integrating a platform

This guide is for any business that wants to use portable reputation: a payments provider, a rental or real estate platform, a freelance or trade platform, or a marketplace. There are three ways in, and you can use one or all of them.

| Path | What you do | Needs approval |
| --- | --- | --- |
| Read | Look up a user's score and outcome count before you trust them | No |
| Report | Record outcomes from your own system (paid on time, tenancy completed, job delivered) | Yes |
| Escrow | Use the Imshubs escrow, which reports outcomes for you | Yes |

## Read a score (no approval needed)

Resolve the member's ENS name, then read the `Reputation` contract. On Sepolia, with viem:

```ts
const address = await client.getEnsText({ name: "tunde.imshubs.eth", key: "imshubs.address" });
const score = await client.readContract({ address: REPUTATION, abi, functionName: "getReputation", args: [address] });
const outcomes = await client.readContract({ address: REPUTATION, abi, functionName: "getOutcomeCount", args: [address] });
```

The name's text records also carry `imshubs.reputation-contract`, so a reader can find the contract from the name alone.

## Report outcomes from your own system

The registry owner approves your platform address and allows your reporter address:

```solidity
reputation.approvePlatform(platformAddress, "Your Platform Name");
reputation.setReporter(reporterAddress, true);
```

Your reporter then records outcomes. `delta` is positive for a good outcome and negative for a bad one, and `contextHash` points at your own off-chain record:

```solidity
reputation.recordOutcome(user, platformAddress, 10, keccak256(abi.encode(yourRecordId)));
```

Scores never drop below zero. Every outcome emits `ReputationUpdated`, so anyone can audit what was reported and by which platform.

## Use the escrow

The rest of this guide covers the escrow path, where outcomes are reported automatically when a deal settles.

## 1. Get approved for escrow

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
