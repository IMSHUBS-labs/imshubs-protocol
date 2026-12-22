import {
  createPublicClient, createWalletClient, defineChain, encodeFunctionData, fallback, getAddress, http, isAddress,
  isHex, keccak256, parseAbi, parseEventLogs, toBytes, toHex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { normalize, packetToBytes } from "viem/ens";
import { ESCROW_ABI, OUTCOMES, PROFILE_ABI, REPUTATION_ABI, STATES } from "../../app/abi.js";
import { canonicalDelivery, canonicalTerms, deliveryComplete, termsProblem } from "../../app/policy.js";
import { REQUEST_LIFETIME_SECONDS, claimMessage, dealMessage, openerOf, practiceMessage } from "../../app/messages.js";
import { PLATFORM_POLICY, canonicalPolicy } from "../../app/platform-policy.js";
import { PRACTICE_RESULTS, findJob, jobContext } from "../../app/practice.js";
import { contractReason } from "../../app/errors.js";
import { DAY, isUsername, memberRecords } from "../../app/rules.js";

// Imshubs server. It holds two keys:
//   PLATFORM_KEY  an approved platform. On the real contracts it only opens deals: it cannot accept, fund,
//                 release, refund or judge one. Disputes are ruled by the arbiter's own wallet.
//                 It also writes the "See it move" demo's results to the separate practice record.
//   ENS_KEY       writes records for names under the parent ENS name.
// It also keeps the readable terms and delivery notes. Their hashes are on-chain, so it cannot
// change them, and anyone holding a copy can put it back.

const escrowAbi = parseAbi(ESCROW_ABI);
const profileAbi = parseAbi(PROFILE_ABI);
const reputationAbi = parseAbi(REPUTATION_ABI);
const hashOf = (text) => keccak256(toBytes(text));
const policyHash = hashOf(canonicalPolicy(PLATFORM_POLICY));
const resolverAbi = parseAbi([
  "function setText(bytes name, string key, string value)",
  "function setAddress(bytes name, uint256 coinType, bytes addressBytes)",
  "function multicall(bytes[] data) returns (bytes[])",
]);
const ETH_COIN_TYPE = 60n;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const cors = (env) => ({
  "access-control-allow-origin": env.ALLOWED_ORIGIN || "*",
  "access-control-allow-headers": "content-type",
  "access-control-allow-methods": "GET,POST,OPTIONS",
});
const json = (env, data, status = 200) =>
  new Response(JSON.stringify(data, (_, v) => (typeof v === "bigint" ? v.toString() : v)), {
    status, headers: { "content-type": "application/json", ...cors(env) },
  });

// ---------- chain ----------
// SEPOLIA_RPC_URL can list several endpoints separated by commas. They are tried in order.
const transportFor = (env) => fallback(env.SEPOLIA_RPC_URL.split(",").map((u) => http(u.trim())));

function chainFor(env) {
  if (Number(env.CHAIN_ID) !== sepolia.id) {
    return defineChain({
      id: Number(env.CHAIN_ID), name: "local", nativeCurrency: sepolia.nativeCurrency,
      rpcUrls: { default: { http: env.SEPOLIA_RPC_URL.split(",") } },
    });
  }
  if (!env.ENS_UNIVERSAL_RESOLVER) return sepolia;
  const ensUniversalResolver = { ...sepolia.contracts.ensUniversalResolver, address: env.ENS_UNIVERSAL_RESOLVER };
  return { ...sepolia, contracts: { ...sepolia.contracts, ensUniversalResolver } };
}
const reader = (env) => createPublicClient({ chain: chainFor(env), transport: transportFor(env) });
const accountFor = (key) => privateKeyToAccount(key.startsWith("0x") ? key : `0x${key}`);
const signer = (env, key) => createWalletClient({ account: accountFor(key), chain: chainFor(env), transport: transportFor(env) });

const readDeal = (env, id) =>
  reader(env).readContract({ address: env.ESCROW_ADDRESS, abi: escrowAbi, functionName: "getDeal", args: [id] });

// ---------- storage ----------
// Keys carry the escrow's address, so deal numbers never clash with an earlier deployment.
const keyFor = (env, key) => `${env.ESCROW_ADDRESS.slice(2, 10).toLowerCase()}:${key}`;
const load = async (env, key, empty) => JSON.parse((await env.STORE.get(keyFor(env, key))) || "null") ?? empty;
const save = (env, key, value, options) => env.STORE.put(keyFor(env, key), JSON.stringify(value), options);

// ---------- limits and signatures ----------
async function rateLimit(env, bucket, limit, windowSeconds) {
  const key = `rl:${bucket}:${Math.floor(Date.now() / 1000 / windowSeconds)}`;
  const count = await load(env, key, 0);
  if (count >= limit) throw new HttpError(429, "Too many requests, try again later");
  await save(env, key, count + 1, { expirationTtl: windowSeconds * 2 });
}

// Checks a signed request: right wallet, not expired, not used before. Smart accounts work too.
async function requireSigned(env, address, message, body) {
  if (!isAddress(address)) throw new HttpError(400, "Bad address");
  const now = Math.floor(Date.now() / 1000);
  const expires = Number(body.expires);
  if (!(expires > now && expires <= now + REQUEST_LIFETIME_SECONDS) || !body.nonce) {
    throw new HttpError(400, "This request has expired. Please try again");
  }
  const ok = isHex(body.signature) && (await reader(env).verifyMessage({ address, message, signature: body.signature }).catch(() => false));
  if (!ok) throw new HttpError(401, "Signature does not match the address");
  const used = `used:${keccak256(toBytes(message))}`;
  if (await load(env, used, null)) throw new HttpError(409, "This request was already used");
  await save(env, used, 1, { expirationTtl: REQUEST_LIFETIME_SECONDS * 2 });
}

// ---------- deals ----------
const limits = (env) => ({
  maxDealWei: env.MAX_DEAL_WEI, maxDeliveryDays: Number(env.MAX_DELIVERY_DAYS), releaseDays: Number(env.RELEASE_DAYS),
});

async function openDeal(env, body) {
  const { buyer, seller, amountWei, terms } = body;
  if (!isAddress(buyer) || !isAddress(seller)) throw new HttpError(400, "Bad address");
  if (getAddress(buyer) === getAddress(seller)) throw new HttpError(400, "Buyer and seller must differ");
  const problem = termsProblem(terms);
  if (problem) throw new HttpError(400, problem);
  if (terms.policy !== policyHash) throw new HttpError(400, "The platform's policy has changed. Refresh the page and read it again");
  if (Number(terms.maxDays) > limits(env).maxDeliveryDays) throw new HttpError(400, `Delivery can take at most ${limits(env).maxDeliveryDays} days`);
  if (!/^\d+$/.test(String(amountWei))) throw new HttpError(400, "Bad amount");
  const amount = BigInt(amountWei);
  if (amount > BigInt(env.MAX_DEAL_WEI)) throw new HttpError(400, "Amount is above this demo's limit");

  const opener = openerOf(body);
  await requireSigned(env, opener, dealMessage(body), body);
  await rateLimit(env, `deal:${opener.toLowerCase()}`, Number(env.DEALS_PER_WALLET_PER_HOUR), 3600);
  await rateLimit(env, "deals", Number(env.DEALS_PER_DAY), DAY);

  const client = reader(env);
  const wallet = signer(env, env.PLATFORM_KEY);
  // The simulation returns the contract's own reason before any gas is spent.
  const { request } = await client.simulateContract({
    account: wallet.account, address: env.ESCROW_ADDRESS, abi: escrowAbi, functionName: "createEscrow",
    args: [
      getAddress(buyer), getAddress(seller), amount, hashOf(canonicalTerms(terms)),
      BigInt(Math.round(Number(terms.maxDays) * DAY)), BigInt(limits(env).releaseDays * DAY),
    ],
  });
  const hash = await wallet.writeContract(request);
  const receipt = await client.waitForTransactionReceipt({ hash });
  const [event] = parseEventLogs({ abi: escrowAbi, logs: receipt.logs, eventName: "EscrowCreated" });
  const id = event.args.escrowId.toString();

  await save(env, `deal:${id}`, { terms, delivery: null });
  await save(env, `policy:${policyHash}`, PLATFORM_POLICY); // so this version can be read after a newer one
  for (const who of [buyer, seller, event.args.arbiter]) {
    const key = `user:${who.toLowerCase()}`;
    await save(env, key, [...(await load(env, key, [])), id]);
  }
  return { id, tx: hash };
}

const dealId = (raw) => {
  if (!/^\d+$/.test(String(raw))) throw new HttpError(400, "Bad deal number");
  return BigInt(raw);
};

// Stores the readable terms or delivery note. No signature is needed: only the text whose hash is
// already on-chain is accepted.
async function saveDetails(env, body) {
  const id = dealId(body.id);
  const deal = await readDeal(env, id).catch(() => null);
  if (!deal) throw new HttpError(404, "Unknown deal");
  const record = await load(env, `deal:${id}`, { terms: null, delivery: null });
  if (body.terms) {
    if (termsProblem(body.terms) || hashOf(canonicalTerms(body.terms)) !== deal.termsHash) {
      throw new HttpError(400, "These terms do not match the deal");
    }
    record.terms = body.terms;
  }
  if (body.delivery) {
    if (!deliveryComplete(body.delivery) || hashOf(canonicalDelivery(body.delivery)) !== deal.deliveryHash) {
      throw new HttpError(400, "This delivery note does not match the deal");
    }
    record.delivery = body.delivery;
  }
  await save(env, `deal:${id}`, record);
  return { ok: true };
}

async function getDeal(env, raw) {
  const id = dealId(raw);
  const record = await load(env, `deal:${id}`, null);
  if (!record) throw new HttpError(404, "Unknown deal");
  const deal = await readDeal(env, id);
  return { id: id.toString(), ...record, ...deal, state: STATES[deal.state] };
}

async function getPolicy(env, hash) {
  const policy = hash === policyHash ? PLATFORM_POLICY : await load(env, `policy:${hash}`, null);
  if (!policy) throw new HttpError(404, "Unknown policy version");
  return policy;
}

// ---------- practice ----------
// The "See it move" demo. A sample platform adds one result to a visitor's practice record, after
// the visitor's practice wallet signs to allow it. It writes only to the practice registry.
async function practiceResult(env, body, request) {
  const { user, platform, job, result } = body;
  if (!isAddress(env.PRACTICE_REPUTATION_ADDRESS || "")) throw new HttpError(503, "The demo is not set up on this server yet");
  const found = findJob(platform, job);
  if (!found || !Object.hasOwn(PRACTICE_RESULTS, result)) throw new HttpError(400, "Unknown job or result");
  await requireSigned(env, user, practiceMessage(body), body);
  const doneKey = `practice:${user.toLowerCase()}:${platform}:${job}`;
  if (await load(env, doneKey, null)) throw new HttpError(409, "This job is already on the practice record");
  await rateLimit(env, `practice:${request.headers.get("cf-connecting-ip") || "local"}`, Number(env.PRACTICE_PER_VISITOR_PER_HOUR), 3600);
  await rateLimit(env, "practice", Number(env.PRACTICE_PER_DAY), DAY);

  const client = reader(env), wallet = signer(env, env.PLATFORM_KEY);
  // Real deals come first: the demo stops before the wallet that opens them runs low.
  if ((await client.getBalance({ address: wallet.account.address })) < BigInt(env.LOW_BALANCE_WEI)) throw new HttpError(503, "The demo is paused because its test wallet is low");
  const { request: tx } = await client.simulateContract({
    account: wallet.account, address: env.PRACTICE_REPUTATION_ADDRESS, abi: reputationAbi, functionName: "recordOutcome",
    args: [getAddress(user), found.job.client, found.platform.address, OUTCOMES.indexOf(PRACTICE_RESULTS[result]), 0n, hashOf(jobContext(platform, job))],
  });
  const hash = await wallet.writeContract(tx);
  await client.waitForTransactionReceipt({ hash });
  await save(env, doneKey, 1);
  return { tx: hash };
}

// ---------- names ----------
async function claimName(env, body) {
  const { address, username } = body;
  await requireSigned(env, address, claimMessage(body), body);
  await rateLimit(env, `claim:${address.toLowerCase()}`, Number(env.CLAIMS_PER_WALLET_PER_HOUR), 3600);
  await rateLimit(env, "claims", Number(env.CLAIMS_PER_DAY), DAY);

  // The name must match the username the wallet holds on the Profile contract.
  const client = reader(env);
  const profile = await client.readContract({ address: env.PROFILE_ADDRESS, abi: profileAbi, functionName: "getProfile", args: [getAddress(address)] }).catch(() => null);
  if (!profile || profile.username !== username || !isUsername(username)) throw new HttpError(403, "Create your Imshubs profile with this username first");

  const full = `${username}.${env.ENS_NAME}`;
  const resolver = await client.getEnsResolver({ name: normalize(env.ENS_NAME) });
  const name = toHex(packetToBytes(normalize(full)));
  const records = memberRecords({
    username, role: "member", address: getAddress(address), chainId: env.CHAIN_ID,
    profile: env.PROFILE_ADDRESS, reputation: env.REPUTATION_ADDRESS, escrow: env.ESCROW_ADDRESS,
  });
  const calls = [
    encodeFunctionData({ abi: resolverAbi, functionName: "setAddress", args: [name, ETH_COIN_TYPE, getAddress(address)] }),
    ...Object.entries(records).map(([k, v]) => encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [name, k, v] })),
  ];
  const wallet = signer(env, env.ENS_KEY);
  const { request } = await client.simulateContract({ account: wallet.account, address: resolver, abi: resolverAbi, functionName: "multicall", args: [calls] });
  const hash = await wallet.writeContract(request);
  await client.waitForTransactionReceipt({ hash });

  await save(env, "names:index", { ...(await load(env, "names:index", {})), [username]: getAddress(address) });
  return { name: full, tx: hash };
}

const listNames = async (env) => ({
  names: Object.entries(await load(env, "names:index", {})).map(([u, address]) => ({ name: `${u}.${env.ENS_NAME}`, address })),
});

// ---------- status ----------
// Shows whether the server can still pay for the steps it covers.
async function status(env) {
  const client = reader(env);
  const low = BigInt(env.LOW_BALANCE_WEI);
  const check = async (key) => {
    if (!key) return { configured: false };
    const { address } = accountFor(key);
    const balance = await client.getBalance({ address });
    return { address, balance, low: balance < low };
  };
  const [platform, ens] = await Promise.all([check(env.PLATFORM_KEY), check(env.ENS_KEY)]);
  return { platform, ens };
}

const GET = {
  health: async () => ({ ok: true }),
  status,
  limits: async (env) => limits(env),
  names: listNames,
  deal: getDeal,
  policy: getPolicy,
  deals: async (env, who) => ({ ids: await load(env, `user:${String(who).toLowerCase()}`, []) }),
};
const POST = { deal: openDeal, details: saveDetails, claim: claimName, practice: practiceResult };

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { headers: cors(env) });
    const [, route, argument] = new URL(request.url).pathname.split("/");
    const table = { GET, POST }[request.method] || {};
    try {
      if (!Object.hasOwn(table, route)) throw new HttpError(404, "Not found");
      const input = request.method === "POST" ? await request.json().catch(() => { throw new HttpError(400, "Bad request"); }) : argument;
      return json(env, await table[route](env, input, request));
    } catch (e) {
      const reason = contractReason(e);
      if (reason) return json(env, { error: reason }, 400);
      if (e.status) return json(env, { error: e.message }, e.status);
      // Details can include the private RPC address, so they stay in the server's log.
      console.error(route, e.shortMessage || e.message);
      return json(env, { error: "The server could not finish this. Please try again" }, 500);
    }
  },
};
