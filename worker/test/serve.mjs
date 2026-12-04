// Local stack for browser testing: deploys the contracts to a local Hardhat node, serves the
// worker on :8787 and the web app on :8788 with a config that points at the local stack.
import { createPublicClient, createWalletClient, http, parseEther, defineChain } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import fs from "fs";
import http_ from "http";
import path from "path";
import worker from "../src/index.js";

const rpc = "http://127.0.0.1:8545";
const chain = defineChain({ id: 31337, name: "local", nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [rpc] } } });
const keys = [
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
];
const [owner] = keys.map((k) => privateKeyToAccount(k));
const pub = createPublicClient({ chain, transport: http(rpc) });
const wal = createWalletClient({ account: owner, chain, transport: http(rpc) });
const art = (n) => JSON.parse(fs.readFileSync(`artifacts/contracts/${n}.sol/${n}.json`, "utf8"));
const deploy = async (name, args = []) => {
  const a = art(name);
  return (await pub.waitForTransactionReceipt({ hash: await wal.deployContract({ abi: a.abi, bytecode: a.bytecode, args }) })).contractAddress;
};
const call = async (address, name, fn, args) => pub.waitForTransactionReceipt({ hash: await wal.writeContract({ address, abi: art(name).abi, functionName: fn, args }) });

const profile = await deploy("Profile");
const reputation = await deploy("Reputation", [owner.address]);
const escrow = await deploy("Escrow", [reputation, 3n * 86400n]);
await call(reputation, "Reputation", "setReporter", [escrow, true]);
await call(reputation, "Reputation", "approvePlatform", [privateKeyToAccount(keys[1]).address, "Imshubs Marketplace"]);

const store = new Map();
const env = {
  SEPOLIA_RPC_URL: rpc, CHAIN_ID: "31337", PLATFORM_KEY: keys[1], ESCROW_ADDRESS: escrow, PROFILE_ADDRESS: profile,
  REPUTATION_ADDRESS: reputation, MAX_DEAL_WEI: parseEther("0.01").toString(), ALLOWED_ORIGIN: "*",
  STORE: { get: async (k) => store.get(k) ?? null, put: async (k, v) => void store.set(k, v) },
};
http_.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const r = await worker.fetch(new Request(`http://localhost:8787${req.url}`, { method: req.method, body: ["GET", "OPTIONS"].includes(req.method) ? undefined : Buffer.concat(chunks) }), env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(await r.text());
}).listen(8787);

const appDir = path.resolve("app");
http_.createServer((req, res) => {
  const url = req.url.split("?")[0];
  if (url === "/config.json") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ chainId: 31337, rpc, workerUrl: "http://localhost:8787", ensParent: "imshubs.eth", profile, reputation, escrow, seeds: [] }));
  }
  const file = path.join(appDir, url === "/" ? "index.html" : url);
  if (!fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  const type = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" }[path.extname(file)] || "text/plain";
  res.writeHead(200, { "content-type": type });
  res.end(fs.readFileSync(file));
}).listen(8788);
console.log("READY");
