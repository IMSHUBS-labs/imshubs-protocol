# Evidence

## Tests

| Command | What it covers |
| --- | --- |
| `npm test` | The contracts, the code shared by the app and server, and the agents |
| `test/Attacks.test.ts` | Dishonest users: false deliveries, unwanted deals, rushed rulings, score farming, reporters posing as another platform |
| `npm run test:server` | The server against a local chain, including every request it must refuse |
| `npm run test:browser` | The app in a real browser: every way a deal can end, a dispute seen by all three people, the server going down, and phone width |
| `npm run coverage` | Contract coverage |

The first four run on every pull request.

## On Sepolia

The contract addresses are in [deployments/sepolia.json](../deployments/sepolia.json), and every deal can be followed on Etherscan. Version 0.1 was deployed on 4 December 2026 and its source was verified.
