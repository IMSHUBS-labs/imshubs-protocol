# Integrating a platform

| Path | What you do | Approval |
| --- | --- | --- |
| Read | Look up a record before you trust someone | Not needed |
| Report | Record outcomes from your own system | Needed |
| Escrow | Open deals that report their own outcomes | Needed |

To ask for test network approval, message us on [Discord](https://discord.gg/UQkSV7xhTT) with your platform's name and wallet address. For the escrow, also send the wallet of the person who will rule on your disputes.

Addresses are in [deployments/sepolia.json](../deployments/sepolia.json). The function lists below come from [app/abi.js](../app/abi.js), which you can copy.

## Read a record

With viem, and `app/abi.js` and `deployments/sepolia.json` copied next to your file:

```js
import { createPublicClient, http, parseAbi } from "viem";
import { sepolia } from "viem/chains";
import { PROFILE_ABI, REPUTATION_ABI } from "./abi.js";
import deployment from "./sepolia.json" with { type: "json" };

const client = createPublicClient({ chain: sepolia, transport: http("https://ethereum-sepolia-rpc.publicnode.com") });
const read = (address, abi, functionName, ...args) => client.readContract({ address, abi: parseAbi(abi), functionName, args });

const who = await read(deployment.profile, PROFILE_ABI, "ownerOfUsername", "tunde");
const score = await read(deployment.reputation, REPUTATION_ABI, "getReputation", who);
const record = await read(deployment.reputation, REPUTATION_ABI, "getRecord", who);
console.log({ who, score, record });
```

`ownerOfUsername` returns the zero address if nobody has the name.

**Read the record, not only the score.** A score of 30 from one partner means less than 30 from three. `record` holds `completed`, `disputesWon`, `disputesLost`, `defaulted` (missed deliveries), `counterparties` (different partners) and `value` (in wei). `getPlatformRecord(user, platform)` shows what was earned on one platform.

A new user has an empty record. Decide what that means in your product, for example a smaller first deal.

## Report outcomes

The registry owner links your reporter wallet or contract to your platform. After that you can write for your platform and no other:

```solidity
reputation.recordOutcome(
    user,
    counterparty,                   // the other side, or address(0) if there is none
    yourPlatform,
    IReputation.Outcome.Completed,  // or DisputeWon, DisputeLost, Defaulted
    valueInWei,                     // or 0 if it does not apply
    contextHash                     // hash of your own record of the deal
);
```

You say what happened. The registry sets the points: 10 for a completed deal, 5 for a dispute won, and 20 lost for a dispute lost or a missed delivery. Only the first three outcomes with the same counterparty add points, but every outcome stays in the record.

These records are public and permanent. Do not report anything you would not be allowed to publish about a person.

## Use the escrow

Your platform opens the deal. The buyer and the seller do everything else from their own wallets.

```js
await escrow.write.createEscrow([buyer, seller, amountInWei, termsHash, deliverySeconds, releaseSeconds]);
```

- `termsHash`: hash of the agreed terms. Say what counts as done and what proof is needed, because that is all an arbiter can judge. Put the hash of your own policy in the terms too, so both sides can prove which version they accepted. `app/policy.js` shows one way. Include something random, so it is unique and cannot be guessed. Keep the terms, and give both sides a copy.
- `deliverySeconds`: how long the seller has to deliver after payment. From 1 hour to 90 days.
- `releaseSeconds`: how long the buyer has to check after delivery. The same limits apply.

| Who | Can call |
| --- | --- |
| Seller | `acceptDeal`, `markDelivered`, `refund`, `claimAfterDeadline`, `answerDispute` |
| Buyer | `fundEscrow`, `release`, `raiseDispute`, `reclaimUndelivered` |
| Arbiter | `resolveDispute`, once the seller has answered or the response time has passed |
| Buyer or seller | `claimExpiredDispute`, if the arbiter did not rule in time |
| Buyer, seller or platform | `cancel`, before payment. Anyone can after the offer expires |
| Anyone owed money | `withdraw`, if a payment to them could not be delivered |

Your platform cannot be the buyer, seller or arbiter of its own deals. `getDeal(id)` returns everything about a deal. Its `deadline` always means the end of the current step.
