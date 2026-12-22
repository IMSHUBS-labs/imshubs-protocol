# Security

The contracts are not audited and run on a test network only. Do not use them with real funds.

## Reporting a problem

Please do not open a public issue for a security problem. Use **Report a vulnerability** under this repository's Security tab, which only the maintainers can see. If that button is missing, send a direct message to a maintainer on [Discord](https://discord.gg/UQkSV7xhTT) and ask for a private channel.

Say what you found, how to repeat it, and what someone could do with it. A failing test is the most useful form. There is no paid bounty at the moment.

## What we most want to hear about

- A way to take, lock or redirect money held by the escrow.
- A way to change someone's record without a deal they accepted.
- A way for one reporter or platform to act as another.
- A way to rule on a dispute without being the named arbiter.

`test/Attacks.test.ts` holds the attacks we already know about and defend against.
