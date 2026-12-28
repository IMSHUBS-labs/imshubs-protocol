# IMSHUBS Protocol
<!-- Question of the week: start. Each week, change the date, the question and the link. To clear it, delete everything from this line to the end line. -->
> **Question of the week** (28 December 2026)
>
> Two people disagree about a deal, and nobody steps in to decide. Today the contract splits the money in half. What would be fairer, and which disputes would your idea still not solve?
>
> Share your answer [on GitHub](https://github.com/IMSHUBS-labs/imshubs-protocol/issues). You don't need to write code to join in.
<!-- Question of the week: end -->

**Independent Market System Hubs.** An open trust layer for commerce: a portable profile and a portable reputation that belong to the user, with non-custodial escrow as the first way to earn it.

**Source verified on Sepolia Etherscan:** [Profile](https://sepolia.etherscan.io/address/0x7BA8da161947C7352f79CCb74b7d1A5A5f4c7067#code), [Reputation](https://sepolia.etherscan.io/address/0x60523056074eB675eE02C204983Df84f5853bC5E#code), [Escrow](https://sepolia.etherscan.io/address/0xC1fcEbc1614dB3f9bCD564521c4C2Bd5B9C6995b#code).

Today, reputation is stuck inside each platform. A merchant, supplier, freelancer or tenant who spent years earning a good record starts again at zero on the next platform, and the history stays in a company's database instead of belonging to the person who earned it. IMSHUBS is not a marketplace. It is open source infrastructure that any business can plug into, so that trust moves with the user.

### The layer, and the first reporter

- **The layer** is the `Reputation` contract plus the `Profile` contract, with an ENS name (`username.imshubs.eth`) as the readable identity. Any approved platform can read a score for any address, including people it has never served.
- **A reporter** is anything allowed to write an outcome into that layer, such as "completed a deal" or "lost a dispute". `Escrow` is the first reporter: when a deal settles, it records the result by itself.
- **Other reporters** can be added by the registry owner with `setReporter`. A payments company could report on-time payments, a rental platform could report completed tenancies, a freelance platform could report delivered jobs. These are examples of what the design allows. None of these companies has integrated today.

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

Because reputation is stored against the user's address, a second platform that has never seen this user can read their score before deciding how much to trust them. See [docs/integration.md](docs/integration.md) for how a platform reads scores, reports outcomes from its own system, or uses the escrow.

Evidence that it works (tests, live Sepolia checks and contract links) is collected in [docs/evidence.md](docs/evidence.md).

## Try it

```bash
npm install
npm test            # run the test suite
npm run coverage    # coverage report
npm run demo        # local demo: a deal on one platform, reputation read from another
```

The demo shows a supplier completing a deal on a supplier marketplace, then a separate trade network reading the supplier's portable score without ever having traded with them.

## Live demo on Sepolia

- App: https://imshubs-app.pages.dev
- Server: https://imshubs-worker.hotechy2020.workers.dev (`/health` should answer `{"ok":true}`)
- Contracts on Sepolia: `Profile` [0x7BA8da161947C7352f79CCb74b7d1A5A5f4c7067](https://sepolia.etherscan.io/address/0x7BA8da161947C7352f79CCb74b7d1A5A5f4c7067), `Reputation` [0x60523056074eB675eE02C204983Df84f5853bC5E](https://sepolia.etherscan.io/address/0x60523056074eB675eE02C204983Df84f5853bC5E), `Escrow` [0xC1fcEbc1614dB3f9bCD564521c4C2Bd5B9C6995b](https://sepolia.etherscan.io/address/0xC1fcEbc1614dB3f9bCD564521c4C2Bd5B9C6995b)
- ENS parent name: `imshubs.eth` on Sepolia

Everyone who signs up gets a name of the form `username.imshubs.eth`. The name resolves to the member's wallet, and its text records carry an agent description, the role, and the addresses of the three contracts. A platform that has never seen the member can resolve the name, read the score from the `Reputation` contract, and decide how much to trust them.

### How a judge can test it

You need a wallet on the Sepolia test network. Use a fresh test wallet. Never use a wallet that holds real funds.

1. **Quick look, no wallet needed.** Open the app, stay on Discover, and type part of a name such as `tunde`. The cards show live scores read from the chain and names resolved through ENS. Nothing here is hard-coded.
2. **Full cycle, two wallets.** Free test ETH comes from the [Google Cloud Sepolia faucet](https://cloud.google.com/application/web3/faucet/ethereum/sepolia) or the [Alchemy faucet](https://www.alchemy.com/faucets/ethereum-sepolia). About 0.03 ETH per wallet is plenty.
   - Wallet A (seller): My account, create a profile, then claim the name. You sign a message and the server writes the ENS records.
   - Wallet B (buyer): do the same, then open Deals and start a deal with wallet A's name as the seller. Deals are capped at 0.01 ETH.
   - The buyer signs to fund. The seller opens Deals and submits what was delivered. The buyer then sees a recommendation from the rule-based buyer agent and signs either the release or a dispute.
   - Back on Discover, search both names. The scores moved because of what you signed.
3. **Phone wallets.** On a phone, open the app inside the MetaMask app browser, or use the QR code link to connect any WalletConnect wallet.

Before every action the app shows what will happen, whether you sign a message or a transaction, the network fee and who pays it. Imshubs never charges a fee.

If your wallet shows a message such as "Requested resource not available", its default Sepolia connection is struggling. In the wallet, open Settings, Networks, Sepolia and set the RPC URL to `https://ethereum-sepolia-rpc.publicnode.com`.

### What it costs

- Imshubs takes no fee. The contracts have no fee logic: no cut from deals, none from sign-ups.
- Members pay network fees (gas) for transactions they send themselves: creating a profile, funding a deal, releasing or disputing, and withdrawing. On Sepolia that is free test ETH. On a real network it would be real ETH paid to the network, not to Imshubs.
- Members pay nothing for claiming a name, opening a deal or submitting a delivery. They sign a message, and the Imshubs server pays the network fee for those steps.
- Who should fund the steps the server covers on a real network is an open question. A fee, a paid plan or platform-paid gas are all possible, and none is decided or built. Nothing is charged today.

### What the server can and cannot do

The server (a Cloudflare Worker) holds two keys. One belongs to the approved platform wallet. It opens deals and resolves disputes, and it cannot fund, release or withdraw anything on a user's behalf. The other writes ENS records for new members. Funding, release, dispute and withdrawal are always signed in the user's own wallet. Deals are limited to 0.01 test ETH.

The buyer agent is a transparent rule set: item, quantity and a maximum number of days, written into the deal and compared with what the seller reports. It is not a language model. The agent recommends and the human signs.

## Status

This is an early MVP.

- Contracts, tests and a local demo are in this repository.
- Test coverage: 100% of lines across the contracts.
- Deployed to Sepolia with a working web app, a small server, and ENS names under `imshubs.eth`.
- **Not audited.** Do not use with real funds.

**Agentic Markets (ETHGlobal, December 2026):** the tag `v0.1-baseline` marks the state of this repository before the hackathon. Work after that tag adds agent support, ENS names and a testnet deployment.

## Roadmap

1. A paid plan that lets a member point their own `.eth` name at their profile. This is roadmap only and is not built.
2. A small integration kit so a platform can connect in a few calls.
3. Richer reputation history stored off-chain (Arweave) and indexed from the `contextHash` carried in `ReputationUpdated` events.
4. Independent security review before any mainnet deployment.
5. Wider ways for platforms to be approved, beyond an owner-managed list.
6. Escrow exits that need both sides: a seller refund, a mutual cancel, and a delivery deadline after which an undelivered deal refunds the buyer.
7. Dispute rulings by an arbiter panel instead of the platform, and a multisig as the registry owner, before mainnet.

## Design notes and limits

- The registry owner decides which platforms are approved. This keeps early reputation hard to fake, and it is a deliberate trade-off that can be relaxed later.
- Disputes are resolved by the platform that opened the deal. A time-based fallback stops funds from being locked if the platform disappears.
- Funds never return to the buyer on their own. A buyer who does nothing lets the seller collect after the release deadline (7 days in the app), so the buyer must release or dispute before then. If a dispute is never settled, either side can claim an even split after 3 days. The app shows both deadlines and the matching buttons. A seller cannot refund a buyer directly yet.
- Payouts that a recipient refuses to accept are held for later withdrawal, so a hostile contract cannot block a deal from settling.
- Escrow currently holds native ETH. Token support is planned.
- Names under `imshubs.eth` are issued by the server and are first come, first served. They are records on the parent name, not tokens a member holds, and the demo does not verify who is behind a name. Trust comes from the on-chain history behind the wallet, which is why every card shows the wallet, the score and the number of outcomes together.
- The server holds a platform key and an ENS key. Neither can move a user's funds, but a stolen platform key could open deals and settle disputes on that platform. A production platform would use its own key management.
- ENS agent registration through ERC-8004 (ENSIP-25) is not implemented.

## Changes after the submission deadline

The contracts and the protocol logic have not changed since the `v0.1-baseline` tag. After the 6 Dec 2026 submission deadline there were three small changes to the demo app, each only about keeping the live demo working:

1. App reads fall over to backup RPC endpoints when the main one fails.
2. ENS lookup failures are logged to the browser console instead of being ignored.
3. ENS lookups use the previous ENSv2 Universal Resolver (`0x24e1d8e068620b647ca097f961a61055f4f42d72`). On 7 Dec 2026 the ENS team redeployed ENSv2 on Sepolia, which left names registered during the hackathon on the previous deployment, where they no longer resolve through the default resolver. The names and records themselves were not changed.

Planned for later: register the names and records again on the new ENSv2 deployment.

More detail in [docs/architecture.md](docs/architecture.md).

## Contributing

Issues, questions and pull requests are welcome. Join the conversation on [Discord](https://discord.gg/UQkSV7xhTT).

## License

MIT. See [LICENSE](LICENSE).
