# A jury as the arbiter

A platform can name a [Kleros](https://kleros.io) jury as its arbiter. `KlerosArbiter` sits between `Escrow` and the Kleros court. `Escrow` does not change.

**Status:** works in local tests, including against Kleros's own V2 contracts. It has not run on a public network and has not been audited.

## What happens in a dispute

1. The buyer disputes, and the seller answers or runs out of time.
2. Either side calls `openCase` and pays the court fee. The fee is not returned, whoever wins.
3. Both sides give evidence through Kleros's evidence contract. Jurors vote. Either side can appeal inside Kleros.
4. When the ruling is final, anyone can execute it. `Escrow` pays the winner and records the result.

| Case | Result |
|---|---|
| The jury does not decide | After the time limit, either side can split the money evenly. No record changes |
| The two sides settle first | The ruling is noted and changes nothing |
| Nobody pays the fee | Same as no decision |
| The ruling comes after the time limit | It still applies, unless someone has already split the money |
| Executing the ruling fails | Nothing is lost. Anyone can execute it again |

## Try it

```bash
npm run jury:practice          # five disputes, with a stand-in court where we give the rulings
npx hardhat test test/Jury.test.ts
cd kleros-check && npm install --ignore-scripts && npm test   # against Kleros's own contracts
```

## Choosing a court

Settings are in `deployments/jury.json`. The time limit has to be longer than the court needs, because it is fixed when `Escrow` is deployed. Add room for appeals.

| Court | Network | Length without an appeal | Fee for each juror |
|---|---|---|---|
| General (1) | Arbitrum Sepolia | 48 hours | 0.00001 ETH |
| Agentic Commerce (8) | Arbitrum Sepolia | about 38 hours | 0.00027 ETH |
| General (1) | Arbitrum One | about 21 days | 0.005 ETH |
| Agentic Commerce (34) | Arbitrum One | about 38 hours | 0.00027 ETH |

These come from the settings files in the Kleros repository, read on 23 December 2026. Check them on-chain before relying on them. Jurors in the Agentic Commerce Court are expected to be AI agents.

## Before a public test

1. **Ask Kleros to approve the connector.** Their contract has a list of approved contracts. If it is switched on and the connector is not listed, `openCase` fails and the fee stays with the sender. Whether it is on for the test network was not checked.
2. **Publish the jury's rules to IPFS.** Kleros shows a case only if its rules have an IPFS address.
3. **Deploy the test copy:** `PLATFORM_ADDRESS=0x... JURY_POLICY_URI=/ipfs/... npm run jury:arbitrum-sepolia`. This is a separate copy of Imshubs. Its records are not shared with the one on Ethereum Sepolia.

## Known limits

- A slow jury can lose to the clock. The side that expects to lose can split the money as soon as the time limit passes.
- Opening a case close to the time limit wastes the fee, because the jury will not finish in time.
- A jury is not worth its fee on very small deals.
- The app does not have a button for this yet.
- Evidence is public.
