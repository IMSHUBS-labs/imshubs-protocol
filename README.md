# IMSHUBS Protocol

A shared layer for trust in online commerce: portable reputation, non-custodial escrow, and a simple way for any platform to plug both in.

Today, reputation is stuck inside each platform. A merchant or supplier who spent years earning a good track record starts again at zero on the next platform, and the history stays in a company's database instead of belonging to the person who earned it. IMSHUBS is not a marketplace. It is open source infrastructure that marketplaces and existing businesses can build on, so that trust moves with the user.

## How it works

Three contracts, kept small on purpose.

| Contract | What it does |
| --- | --- |
| `Reputation` | Holds a portable score per user address, plus the score earned on each platform. Only platforms approved by the registry owner can have reputation recorded against them. |
| `Escrow` | Holds funds for a deal between a buyer and a seller. The platform that opens the deal never holds the money. Every settled deal feeds the `Reputation` registry. |
| `Profile` | Minimal user-owned identity: a unique username and a pointer to off-chain profile data. |

The flow for one deal:

1. An approved platform opens a deal: `createEscrow(buyer, seller, amount, termsHash, releaseWindow)`.
2. The buyer funds it. Funds are held by the contract.
3. The buyer releases the funds when satisfied. Both sides gain reputation.
4. If something goes wrong, either side raises a dispute and the platform resolves it. The winner gains reputation and the loser loses some.
5. If the buyer goes quiet, the seller can claim after the release deadline. If the platform never resolves a dispute, the funds are split evenly after the resolution window.

Because reputation is stored against the user's address, a second platform that has never seen this user can read their score before deciding how much to trust them. See [docs/integration.md](docs/integration.md).

## Try it

```bash
npm install
npm test            # run the test suite
npm run coverage    # coverage report
npm run demo        # local demo: a deal on one platform, reputation read from another
```

The demo shows a supplier completing a deal on a supplier marketplace, then a separate trade network reading the supplier's portable score without ever having traded with them.

## Status

This is an early MVP.

- Contracts, tests and a local demo are in this repository.
- Test coverage: 100% of lines across the contracts.
- Not yet deployed to a public testnet.
- **Not audited.** Do not use with real funds.

**Agentic Markets (ETHGlobal, December 2026):** the tag `v0.1-baseline` marks the state of this repository before the hackathon. Work after that tag adds agent support, ENS names and a testnet deployment.

## Roadmap

1. Testnet deployment and published contract addresses.
2. A small integration kit so a platform can connect in a few calls.
3. Richer reputation history stored off-chain (Arweave) and indexed from the `contextHash` carried in `ReputationUpdated` events.
4. Independent security review before any mainnet deployment.
5. Wider ways for platforms to be approved, beyond an owner-managed list.

## Design notes and limits

- The registry owner decides which platforms are approved. This keeps early reputation hard to fake, and it is a deliberate trade-off that can be relaxed later.
- Disputes are resolved by the platform that opened the deal. A time-based fallback stops funds from being locked if the platform disappears.
- Payouts that a recipient refuses to accept are held for later withdrawal, so a hostile contract cannot block a deal from settling.
- Escrow currently holds native ETH. Token support is planned.

More detail in [docs/architecture.md](docs/architecture.md).

## Contributing

Issues, questions and pull requests are welcome. Join the conversation on [Discord](https://discord.gg/UQkSV7xhTT).

## License

MIT. See [LICENSE](LICENSE).
