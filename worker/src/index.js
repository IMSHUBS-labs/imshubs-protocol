import {
  createPublicClient, createWalletClient, defineChain, http, parseAbi, toHex, encodeFunctionData,
  verifyMessage, keccak256, toBytes, parseEventLogs, isAddress, getAddress,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { normalize, packetToBytes } from "viem/ens";
import { canonicalTerms, evaluateDelivery } from "../../app/policy.js";
import { dealMessage, deliveryMessage, claimMessage } from "../../app/messages.js";

// Imshubs worker. It holds two keys and neither can move user funds:
//   PLATFORM_KEY  an approved platform: opens deals and resolves disputes (Escrow design).
//   ENS_KEY       writes text records for names under the parent ENS name.
// Users sign every money action (fund, release, dispute, withdraw) in their own wallet.

const escrowAbi = parseAbi([
  "function createEscrow(address buyer, address seller, uint256 amount, bytes32 termsHash, uint64 releaseWindow) returns (uint256)",
  "function resolveDispute(uint256 escrowId, address winner)",
  "function getDeal(uint256 escrowId) view returns ((address platform, address buyer, address seller, uint256 amount, bytes32 termsHash, uint64 releaseWindow, uint64 releaseDeadline, uint64 disputeDeadline, uint8 state))",
  "event EscrowCreated(uint256 indexed escrowId, address indexed platform, address indexed buyer, address seller, uint256 amount, bytes32 termsHash)",
]);
const profileAbi = parseAbi([
  "function getProfile(address user) view returns ((string username, string profileURI, uint64 createdAt))",
  "function ownerOfUsername(string username) view returns (address)",
]);
const resolverAbi = parseAbi([
  "function setText(bytes name, string key, string value)",
  "function multicall(bytes[] data) returns (bytes[])",
]);

const STATE = ["Created", "Funded", "Completed", "Disputed", "Resolved", "Cancelled"];
const DAY = 86400;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function cors(env) {
  return {
    "access-control-allow-origin": env.ALLOWED_ORIGIN || "*",
    "access-control-allow-headers": "content-type",
    "access-control-allow-methods": "GET,POST,OPTIONS",
  };
}
const json = (env, data, status = 200) =>
  new Response(JSON.stringify(data, (_, v) => (typeof v === "bigint" ? v.toString() : v)), {
    status, headers: { "content-type": "application/json", ...cors(env) },
  });

// ENS redeployed ENSv2 on Sepolia on 7 Dec 2026; our names live on the previous deployment.
const PREVIOUS_ENS_UNIVERSAL_RESOLVER = "0x24e1d8e068620b647ca097f961a61055f4f42d72";

function chainFor(env) {
  if (!env.CHAIN_ID || env.CHAIN_ID === "11155111") {
    const address = env.ENS_UNIVERSAL_RESOLVER || PREVIOUS_ENS_UNIVERSAL_RESOLVER;
    return { ...sepolia, contracts: { ...sepolia.contracts, ensUniversalResolver: { ...sepolia.contracts?.ensUniversalResolver, address } } };
  }
  return defineChain({
    id: Number(env.CHAIN_ID), name: "local", nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [env.SEPOLIA_RPC_URL] } },
  });
}

function clients(env, key) {
  const transport = http(env.SEPOLIA_RPC_URL);
  const chain = chainFor(env);
  const publicClient = createPublicClient({ chain, transport });
  const account = key ? privateKeyToAccount(key.startsWith("0x") ? key : `0x${key}`) : undefined;
  const wallet = account ? createWalletClient({ account, chain, transport }) : undefined;
  return { publicClient, wallet, account };
}

async function rateLimit(env, bucket, limit, windowSeconds) {
  const key = `rl:${bucket}:${Math.floor(Date.now() / 1000 / windowSeconds)}`;
  const count = Number((await env.STORE.get(key)) || 0);
  if (count >= limit) throw new HttpError(429, "Too many requests, try again later");
  await env.STORE.put(key, String(count + 1), { expirationTtl: windowSeconds * 2 });
}

async function requireSignature(address, message, signature) {
  if (!isAddress(address)) throw new HttpError(400, "Bad address");
  const ok = await verifyMessage({ address, message, signature }).catch(() => false);
  if (!ok) throw new HttpError(401, "Signature does not match the address");
}


async function openDeal(env, body) {
  const { buyer, seller, amountWei, terms } = body;
  if (!isAddress(seller) || !isAddress(buyer)) throw new HttpError(400, "Bad address");
  if (getAddress(buyer) === getAddress(seller)) throw new HttpError(400, "Buyer and seller must differ");
  if (!terms || !terms.item || Number(terms.quantity) <= 0 || Number(terms.maxDays) <= 0) throw new HttpError(400, "Incomplete terms");
  const amount = BigInt(amountWei);
  if (amount <= 0n || amount > BigInt(env.MAX_DEAL_WEI)) throw new HttpError(400, "Amount outside the demo limit");
  await requireSignature(buyer, dealMessage(body), body.signature);
  await rateLimit(env, `deal:${buyer.toLowerCase()}`, 10, 3600);

  const { publicClient, wallet } = clients(env, env.PLATFORM_KEY);
  const termsHash = keccak256(toBytes(canonicalTerms(terms)));
  const hash = await wallet.writeContract({
    address: env.ESCROW_ADDRESS, abi: escrowAbi, functionName: "createEscrow",
    args: [getAddress(buyer), getAddress(seller), amount, termsHash, BigInt(7 * DAY)],
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  const [event] = parseEventLogs({ abi: escrowAbi, logs: receipt.logs, eventName: "EscrowCreated" });
  const id = event.args.escrowId.toString();

  await env.STORE.put(`deal:${id}`, JSON.stringify({ id, buyer: getAddress(buyer), seller: getAddress(seller), terms, delivery: null }));
  for (const who of [buyer, seller]) {
    const k = `user:${who.toLowerCase()}`;
    const ids = JSON.parse((await env.STORE.get(k)) || "[]");
    ids.push(id);
    await env.STORE.put(k, JSON.stringify(ids));
  }
  return { id, tx: hash };
}

async function submitDelivery(env, body) {
  const record = JSON.parse((await env.STORE.get(`deal:${body.id}`)) || "null");
  if (!record) throw new HttpError(404, "Unknown deal");
  const d = body.delivery || {};
  if (!d.item || Number(d.quantity) < 0 || Number(d.days) < 0) throw new HttpError(400, "Incomplete delivery");
  await requireSignature(record.seller, deliveryMessage(body), body.signature);
  record.delivery = { item: String(d.item), quantity: Number(d.quantity), days: Number(d.days) };
  await env.STORE.put(`deal:${body.id}`, JSON.stringify(record));
  return { ok: true };
}

async function getDeal(env, id) {
  const record = JSON.parse((await env.STORE.get(`deal:${id}`)) || "null");
  if (!record) throw new HttpError(404, "Unknown deal");
  const { publicClient } = clients(env);
  const deal = await publicClient.readContract({ address: env.ESCROW_ADDRESS, abi: escrowAbi, functionName: "getDeal", args: [BigInt(id)] });
  return { ...record, amount: deal.amount, state: STATE[deal.state], releaseDeadline: deal.releaseDeadline, decision: evaluateDelivery(record.terms, record.delivery) };
}

async function resolve(env, body) {
  const info = await getDeal(env, body.id);
  if (info.state !== "Disputed") throw new HttpError(409, `Deal is ${info.state}, not Disputed`);
  const winner = info.decision.action === "release" ? info.seller : info.buyer;
  const { publicClient, wallet } = clients(env, env.PLATFORM_KEY);
  const hash = await wallet.writeContract({ address: env.ESCROW_ADDRESS, abi: escrowAbi, functionName: "resolveDispute", args: [BigInt(body.id), winner] });
  await publicClient.waitForTransactionReceipt({ hash });
  return { winner, reasons: info.decision.reasons, tx: hash };
}

async function claimName(env, body) {
  const { address, username } = body;
  await requireSignature(address, claimMessage(body), body.signature);
  await rateLimit(env, `claim:${address.toLowerCase()}`, 3, 3600);
  const { publicClient, wallet } = clients(env, env.ENS_KEY);

  // The name must match the username the wallet holds on the Profile contract.
  const profile = await publicClient.readContract({ address: env.PROFILE_ADDRESS, abi: profileAbi, functionName: "getProfile", args: [getAddress(address)] }).catch(() => null);
  if (!profile || profile.username !== username) throw new HttpError(403, "Create your Imshubs profile with this username first");
  if (!/^[a-z0-9-]{3,32}$/.test(username)) throw new HttpError(400, "Usernames for ENS names use a-z, 0-9 and hyphens");

  const parent = env.ENS_NAME || "imshubs.eth";
  const full = `${username}.${parent}`;
  const resolver = await publicClient.getEnsResolver({ name: normalize(parent) });
  const dnsName = toHex(packetToBytes(normalize(full)));
  const records = {
    "agent-context": `${username}, an Imshubs member. Deals settle through the Imshubs Escrow contract and earn portable reputation.`,
    "imshubs.role": "member",
    "imshubs.username": username,
    "imshubs.address": getAddress(address),
    "imshubs.profile-contract": env.PROFILE_ADDRESS,
    "imshubs.reputation-contract": env.REPUTATION_ADDRESS,
    "imshubs.escrow-contract": env.ESCROW_ADDRESS,
    "imshubs.chain-id": env.CHAIN_ID,
  };
  const calls = Object.entries(records).map(([k, v]) => encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [dnsName, k, v] }));
  let hash;
  try {
    hash = await wallet.writeContract({ address: resolver, abi: resolverAbi, functionName: "multicall", args: [calls] });
    await publicClient.waitForTransactionReceipt({ hash });
  } catch {
    for (const [k, v] of Object.entries(records)) {
      hash = await wallet.writeContract({ address: resolver, abi: resolverAbi, functionName: "setText", args: [dnsName, k, v] });
      await publicClient.waitForTransactionReceipt({ hash });
    }
  }
  const index = JSON.parse((await env.STORE.get("names:index")) || "{}");
  index[username] = getAddress(address);
  await env.STORE.put("names:index", JSON.stringify(index));
  return { name: full, tx: hash };
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { headers: cors(env) });
    const url = new URL(request.url);
    try {
      if (request.method === "GET" && url.pathname === "/health") return json(env, { ok: true });
      if (request.method === "GET" && url.pathname === "/names") {
        const index = JSON.parse((await env.STORE.get("names:index")) || "{}");
        const parent = env.ENS_NAME || "imshubs.eth";
        return json(env, { names: Object.entries(index).map(([u, address]) => ({ name: `${u}.${parent}`, address })) });
      }
      if (request.method === "GET" && url.pathname.startsWith("/deal/")) return json(env, await getDeal(env, url.pathname.split("/")[2]));
      if (request.method === "GET" && url.pathname.startsWith("/deals/")) {
        const ids = JSON.parse((await env.STORE.get(`user:${url.pathname.split("/")[2].toLowerCase()}`)) || "[]");
        return json(env, { ids });
      }
      if (request.method === "POST") {
        const body = await request.json();
        if (url.pathname === "/deal") return json(env, await openDeal(env, body));
        if (url.pathname === "/delivery") return json(env, await submitDelivery(env, body));
        if (url.pathname === "/resolve") return json(env, await resolve(env, body));
        if (url.pathname === "/claim") return json(env, await claimName(env, body));
      }
      throw new HttpError(404, "Not found");
    } catch (e) {
      const status = e.status || 500;
      return json(env, { error: status === 500 ? (e.shortMessage || e.message) : e.message }, status);
    }
  },
};
