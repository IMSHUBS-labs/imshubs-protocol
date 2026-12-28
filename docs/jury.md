# A jury as the arbiter

A platform can name a [Kleros](https://kleros.io) jury as its arbiter. `KlerosArbiter` sits between `Escrow` and the Kleros court. `Escrow` does not change.

**Status:** works in local tests, including against Kleros's own V2 contracts. It has not run on a public network and has not been audited.

## What happens in a dispute

1. The buyer disputes, and the seller answers or runs out of time.
2. Either side presses **Send to jury** (`openCase`) and pays the court fee. The fee is not returned, whoever wins. The agreed terms, the delivery details, both statements and the platform policy go in the same transaction, so they cannot miss the evidence period.
3. Jurors vote. Either side can appeal inside Kleros.
4. When the ruling is final, anyone can press **Carry out the ruling** (`carryOutRuling`). `Escrow` pays the winner and records the result.

| Case | Result |
|---|---|
| The jury does not decide | After the time limit, either side can split the money evenly. No record changes |
| The two sides settle first | The ruling is noted and changes nothing |
| Nobody pays the fee | Same as no decision |
| The ruling comes after the time limit | It still applies, unless someone has already split the money |
| Carrying out the ruling fails | Nothing is lost. Anyone can do it again |

**Use `carryOutRuling`, not the court's own `executeRuling`.** The court hides a ruling that failed to run. A wallet that estimates gas for `executeRuling` can therefore send too little and see a success that settled nothing. `carryOutRuling` reverts instead, so wallets estimate correctly. It also repairs a failed try.

## The fee is advice, not a limit

The app shows the fee and its share of the deal before anyone agrees or pays. Above 2% (`ADVISED_FEE_PERCENT` in `app/jury.js`) it suggests settling first. It never blocks the choice.

## Try it

```bash
npm run jury:practice          # five disputes, with a stand-in court where we give the rulings
npx hardhat test test/Jury.test.ts
cd kleros-check && npm install --ignore-scripts && npm test   # against Kleros's own contracts
```

## Choosing a court

The test uses the **Agentic Commerce Court** (court 8 on Arbitrum Sepolia). It is meant for small deals, and its jurors are expected to be AI agents. Settings are in `deployments/jury.json`. The time limit has to be longer than the court needs, because it is fixed when `Escrow` is deployed. Add room for appeals.

| Court | Network | Length without an appeal | Fee for each juror |
|---|---|---|---|
| General (1) | Arbitrum Sepolia | 48 hours | 0.00001 ETH |
| Agentic Commerce (8) | Arbitrum Sepolia | about 38 hours | 0.00027 ETH |
| General (1) | Arbitrum One | about 21 days | 0.005 ETH |
| Agentic Commerce (34) | Arbitrum One | about 38 hours | 0.00027 ETH |

These come from the settings files in the Kleros repository, read on 23 December 2026. Check them on-chain before relying on them.

In the Agentic Commerce Court:

- **Evidence closes 15 minutes after a case opens** (45 minutes on Arbitrum One). Later evidence may be ignored unless it was already public. The dispute reason and the seller's answer are already on-chain by then. The full terms are not, because `Escrow` keeps only their fingerprint, so the app sends them with the case.
- **A ruling can be appealed for 36 hours.** The losing side has the first 18 hours.
- **If one side pays for an appeal and the other does not, the side that paid wins.** The winner of the first round has to watch for an appeal.
- **The first appeal** has 7 jurors in the same court. **The second** moves to the Commerce Court, costs at least 0.27 ETH and is longer than the 14 day limit.

## Before a public test

1. **Ask Kleros to approve the connector.** Their contract has a list of approved contracts. If it is switched on and the connector is not listed, `openCase` fails and the fee stays with the sender. Whether it is on for the test network was not checked.
2. **Publish the jury's rules to IPFS.** Kleros shows a case only if its rules have an IPFS address.
3. **Deploy the test copy:** `PLATFORM_ADDRESS=0x... JURY_POLICY_URI=/ipfs/... npm run jury:arbitrum-sepolia`. This is a separate copy of Imshubs. Its records are not shared with the one on Ethereum Sepolia.

## Known limits

- A slow jury can lose to the clock. The side that expects to lose can split the money as soon as the time limit passes.
- Opening a case close to the time limit wastes the fee, because the jury will not finish in time.
- A jury is not worth its fee on very small deals.
- The app shows the jury buttons only when `app/config.json` has a `jury` address. The app itself works only on Ethereum Sepolia, and Kleros's test court is on Arbitrum Sepolia, so a public test also needs the app to support that network.
- The app does not warn about appeals yet. Both sides have to watch the case in Kleros.
- Files are not sent, only their fingerprints and any link the sides add.
- Kleros shows the connector as the sender of the evidence. The text says which side sent it.
- Evidence is public.
