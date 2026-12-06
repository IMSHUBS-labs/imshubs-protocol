# AI usage

This file records where AI tools were used during the Agentic Markets hackathon (December 2026), as the event rules require.

**Tools for the hackathon work (after `v0.1-baseline`):** Claude (Anthropic) was the coding and documentation assistant. The idea, the scope and the roadmap are the owner's.

**Before the hackathon (baseline contracts):** the owner specified the contracts and Claude wrote them, with some early drafting in Antigravity. They were reviewed with DeepSeek, and some research was done in Gemini. These three were not used for the post-baseline work.

**Scope:** only work added after the `v0.1-baseline` tag. The baseline contracts, tests and docs are unchanged by this hackathon work.

## Files and parts assisted by AI

| File or area | What the AI did |
| --- | --- |
| `scripts/agents/run.ts` | Drafted the buyer and seller agent flow |
| `scripts/agents/policy.ts` | Drafted the buyer agent's rule-based delivery check |
| `test/Agents.test.ts` | Drafted the test for the agent flow |
| `hardhat.config.ts`, `package.json`, `.env.example` | Drafted the Sepolia network entry and script names |
| `HACKATHON.md`, `AI_USAGE.md` | Drafted the before and after record |
| `scripts/ens/common.ts`, `scripts/ens/set-records.ts`, `scripts/ens/lookup.ts` | Drafted the ENS record writer and the lookup script |
| `docs/demo/index.html` | Drafted the lookup demo page |
| `app/` (web app: wallet connect, sign-up, directory, trust card, deals) | Drafted the front end |
| `worker/` (platform server and its tests) | Drafted the Cloudflare Worker and its end-to-end tests |
| `scripts/seed.ts`, `scripts/approve-platform.ts`, `scripts/write-config.ts`, `docs/deploy-app.md` | Drafted setup and seeding scripts and the deployment guide |
| `scripts/build-vendor.mjs`, `app/vendor-src/`, `app/vendor/walletconnect.js` | Drafted the QR wallet connection bundle (the bundle itself is third-party WalletConnect code) |
| `app/` name search, error messages, interface redesign, confirmation and progress dialogs, wallet menu with disconnect, reputation history, Developers page | Drafted these additions to the front end |
| `README.md` (live demo, judge guide, costs, layer section, limits), `docs/integration.md` (read and report paths), `docs/evidence.md` | Drafted the documentation added after the baseline |
| `test/Escrow.test.ts` (two tests for a second reporter) | Drafted the tests showing a non-escrow reporter adding to the same score |
| `app/` live strip, deals auto-refresh, generated address avatars, member names on deal cards, buyer and seller filter, wallet recovery and "still waiting" dialog | Drafted these additions to the front end |
| `worker/test/browser.py` | Drafted the browser test that runs the app with a mock wallet |
| `test/` (all tests) | Drafted with AI and reviewed by the owner (57 passing, 98.97% statement coverage, run on a local Hardhat network) |

## What the project owner did

- Conceived Imshubs and has specified it since about 2022, with roadmap and contract design input from developers in the community Discord (for example the `contextHash` event design and the off-chain history path)
- Chose the scope, the tracks and the partner prize target
- Reviews each change before it is kept
- Creates and funds the test wallet, holds the keys, and runs every deployment from his own machine
- Registers the ENS name and signs every ENS transaction
- Tested every live flow on Sepolia in his own wallets (profile, name claim, deal, dispute, QR connection, search)
- Supplied the logo and the WalletConnect project
- Records the demo video in his own voice
- Verifies the Sepolia deployment and the live app in his own wallets

## Prompts and planning

No spec-driven framework is used. Planning notes are kept in a separate document and can be shared on request. The in-product agents are rule-based code, not AI models.
