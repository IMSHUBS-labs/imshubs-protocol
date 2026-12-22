# Contributing

IMSHUBS is open source under the MIT licence. Contributions are voluntary, and there are no paid roles at the moment.

## Ways to help

- Read the contracts in `contracts/` and try to break them. This is the most useful help right now.
- Try the app and open an issue about anything that confused you.
- Build a small reader or reporter with [docs/integration.md](docs/integration.md) and tell us where you got stuck.
- Pick an open issue, or ask on [Discord](https://discord.gg/UQkSV7xhTT).

## Setting up

You need Node 22.

```bash
npm ci
npm test                # contracts, shared code and agents
npm run test:server     # the server against a local chain
npm run test:browser    # the app in a real browser (needs Python and: pip install playwright && playwright install chromium)
npm run demo            # the core idea in the terminal
```

Nothing here needs a real wallet or any test ETH.

## Where things are

| Folder | What it holds |
| --- | --- |
| `contracts/` | Profile, Reputation and Escrow |
| `app/` | The web app. `abi.js`, `policy.js`, `messages.js`, `rules.js` and `errors.js` are shared with the server and scripts |
| `worker/` | The server that opens deals and writes names |
| `scripts/` | Deploying, demo accounts, ENS records and the agents |
| `test/` | Contract and shared-code tests. `Attacks.test.ts` plays dishonest users |

## Pull requests

1. Keep each one about one thing, on its own branch.
2. Add a test that fails without your change.
3. Keep each rule or setting in one place. Settings are in `deployments/parameters.json` and `worker/wrangler.toml`.
4. A contract change means a new deployment with new addresses, so explain why it is worth that.
5. Never commit a private key or a `.env` file.

Found a security problem? See [SECURITY.md](SECURITY.md) first.
