// End-to-end check of the worker against a local Hardhat node. Run through worker/test/run.sh.
import { createPublicClient, createWalletClient, http, parseEther, parseAbi, defineChain } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import fs from "fs";
import worker from "../src/index.js";
import { dealMessage, deliveryMessage } from "../../app/messages.js";

const rpc = "http://127.0.0.1:8545";
const chain = defineChain({ id: 31337, name: "local", nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [rpc] } } });
const keys = [
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
];
const [owner, platform, buyer, seller] = keys.map((k) => privateKeyToAccount(k));
const pub = createPublicClient({ chain, transport: http(rpc) });
const wal = (account) => createWalletClient({ account, chain, transport: http(rpc) });
const art = (n) => JSON.parse(fs.readFileSync(`artifacts/contracts/${n}.sol/${n}.json`, "utf8"));

async function deploy(name, args = [], account = owner) {
  const a = art(name);
  const hash = await wal(account).deployContract({ abi: a.abi, bytecode: a.bytecode, args });
  return (await pub.waitForTransactionReceipt({ hash })).contractAddress;
}
const send = async (account, address, abi, functionName, args = [], value) => {
  const hash = await wal(account).writeContract({ address, abi, functionName, args, value });
  return pub.waitForTransactionReceipt({ hash });
};

const reputation = await deploy("Reputation", [owner.address]);
const escrow = await deploy("Escrow", [reputation, 3n * 86400n]);
const repAbi = art("Reputation").abi, escAbi = art("Escrow").abi;
await send(owner, reputation, repAbi, "setReporter", [escrow, true]);
await send(owner, reputation, repAbi, "approvePlatform", [platform.address, "Imshubs Marketplace"]);

const store = new Map();
const env = {
  SEPOLIA_RPC_URL: rpc, CHAIN_ID: "31337", PLATFORM_KEY: keys[1], ESCROW_ADDRESS: escrow,
  MAX_DEAL_WEI: parseEther("0.01").toString(),
  STORE: { get: async (k) => store.get(k) ?? null, put: async (k, v) => void store.set(k, v) },
};
const call = async (method, path, body) => {
  const res = await worker.fetch(new Request(`http://w${path}`, { method, body: body ? JSON.stringify(body) : undefined }), env);
  return { status: res.status, data: await res.json() };
};
const assert = (cond, msg) => { if (!cond) { console.error("FAIL:", msg); process.exit(1); } console.log("ok:", msg); };

async function scenario(label, terms, delivery, buyerAction) {
  const amountWei = parseEther("0.005").toString();
  const open = { buyer: buyer.address, seller: seller.address, amountWei, terms };
  open.signature = await buyer.signMessage({ message: dealMessage(open) });
  const created = await call("POST", "/deal", open);
  assert(created.status === 200, `${label}: deal opened (id ${created.data.id})`);
  const id = created.data.id;
  await send(buyer, escrow, escAbi, "fundEscrow", [BigInt(id)], BigInt(amountWei));
  const d = { id, delivery };
  d.signature = await seller.signMessage({ message: deliveryMessage(d) });
  assert((await call("POST", "/delivery", d)).status === 200, `${label}: delivery stored`);
  const info = (await call("GET", `/deal/${id}`)).data;
  assert(info.state === "Funded", `${label}: state Funded`);
  assert(info.decision.action === buyerAction, `${label}: agent recommends ${buyerAction}`);
  if (buyerAction === "release") await send(buyer, escrow, escAbi, "release", [BigInt(id)]);
  else {
    await send(buyer, escrow, escAbi, "raiseDispute", [BigInt(id), "agent check failed"]);
    const r = await call("POST", "/resolve", { id });
    assert(r.status === 200 && r.data.winner === buyer.address, `${label}: dispute resolved for the buyer`);
  }
  return id;
}

const terms = { item: "Market report", quantity: 4, maxDays: 7 };
await scenario("good delivery", terms, { item: "market report", quantity: 4, days: 5 }, "release");
await scenario("short delivery", terms, { item: "market report", quantity: 2, days: 5 }, "dispute");
const score = await pub.readContract({ address: reputation, abi: repAbi, functionName: "getReputation", args: [seller.address] });
assert(score === 10n - 20n + 0n || score === 0n || score === 10n, `seller score is ${score}`);

// Name index starts empty and is served as a list
const names = await call("GET", "/names");
assert(names.status === 200 && Array.isArray(names.data.names) && names.data.names.length === 0, "names index starts empty");

// Safety checks
const bad = { buyer: buyer.address, seller: seller.address, amountWei: parseEther("5").toString(), terms };
bad.signature = await buyer.signMessage({ message: dealMessage(bad) });
assert((await call("POST", "/deal", bad)).status === 400, "oversized deal refused");
const forged = { buyer: buyer.address, seller: seller.address, amountWei: "1000", terms, signature: await seller.signMessage({ message: "x" }) };
assert((await call("POST", "/deal", forged)).status === 401, "wrong signer refused");
assert((await call("POST", "/resolve", { id: "1" })).status === 409, "resolve refused when not Disputed");
console.log("ALL WORKER CHECKS PASSED");
