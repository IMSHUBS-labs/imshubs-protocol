// A local copy of everything the server needs: the contracts on a Hardhat node, an approved
// platform with a named arbiter, and an in-memory store. Shared by the server and browser tests.
import { createPublicClient, createWalletClient, defineChain, encodeAbiParameters, http, parseEther } from "viem";
import { mnemonicToAccount } from "viem/accounts";
import fs from "fs";
import worker from "../src/index.js";
import { PRACTICE_PLATFORMS } from "../../app/practice.js";

export const rpc = "http://127.0.0.1:8545";
export const chain = defineChain({ id: 31337, name: "local", nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [rpc] } } });
export const pub = createPublicClient({ chain, transport: http(rpc), pollingInterval: 50 });
const jurySettings = JSON.parse(fs.readFileSync("deployments/jury.json", "utf8"));
const parameters = JSON.parse(fs.readFileSync("deployments/parameters.json", "utf8"));

// Hardhat's public test accounts. Never use them anywhere else.
const accounts = Array.from({ length: 6 }, (_, i) => mnemonicToAccount("test test test test test test test test test test test junk", { addressIndex: i }));
export const [owner, platform, buyer, seller, arbiter, stranger] = accounts;
const keyOf = (a) => `0x${Buffer.from(a.getHdKey().privateKey).toString("hex")}`;

const FOLDERS = { PracticeCourt: "mocks/", KlerosArbiter: "arbitration/" };
export const artifact = (n) => JSON.parse(fs.readFileSync(`artifacts/contracts/${FOLDERS[n] ?? ""}${n}.sol/${n}.json`, "utf8"));
const wallet = (account) => createWalletClient({ account, chain, transport: http(rpc) });
export async function send(account, address, name, functionName, args = [], value) {
  const { request } = await pub.simulateContract({ account, address, abi: artifact(name).abi, functionName, args, value });
  return pub.waitForTransactionReceipt({ hash: await wallet(account).writeContract(request) });
}
async function deploy(name, args = []) {
  const { abi, bytecode } = artifact(name);
  return (await pub.waitForTransactionReceipt({ hash: await wallet(owner).deployContract({ abi, bytecode, args }) })).contractAddress;
}

export async function startStack() {
  const profile = await deploy("Profile");
  const reputation = await deploy("Reputation", [owner.address]);
  const escrow = await deploy("Escrow", [reputation, parseEther(parameters.minAmountEth), BigInt(parameters.responseWindowSeconds), BigInt(parameters.resolutionWindowSeconds)]);
  await send(owner, reputation, "Reputation", "setProtocolReporter", [escrow, true]);
  await send(owner, reputation, "Reputation", "approvePlatform", [platform.address, "Imshubs Demo", arbiter.address]);

  // The practice record used by the demo: a second registry that the platform key can write to.
  const practice = await deploy("Reputation", [owner.address]);
  await send(owner, practice, "Reputation", "setProtocolReporter", [platform.address, true]);
  for (const p of Object.values(PRACTICE_PLATFORMS)) await send(owner, practice, "Reputation", "approvePlatform", [p.address, p.name, "0x0000000000000000000000000000000000000000"]);

  // A jury the platform can switch to: the connector on a practice court, where the test gives the rulings.
  const court = await deploy("PracticeCourt", [parseEther("0.00081")]);
  const courtSettings = encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }], [jurySettings.courtId, jurySettings.jurors, jurySettings.disputeKit].map(BigInt));
  const jury = await deploy("KlerosArbiter", [escrow, court, courtSettings, court, court, JSON.stringify(jurySettings.template)]);

  // The same settings the deployed server uses, with the local addresses on top.
  const settings = Object.fromEntries([...fs.readFileSync("worker/wrangler.toml", "utf8").matchAll(/^([A-Z_]+) = "([^"]*)"/gm)].map((m) => [m[1], m[2]]));
  const store = new Map();
  const env = {
    ...settings, SEPOLIA_RPC_URL: `http://127.0.0.1:1,${rpc}`, // the first endpoint is dead on purpose
    CHAIN_ID: String(chain.id), PLATFORM_KEY: keyOf(platform), ENS_KEY: keyOf(owner),
    PROFILE_ADDRESS: profile, REPUTATION_ADDRESS: reputation, ESCROW_ADDRESS: escrow, PRACTICE_REPUTATION_ADDRESS: practice,
    STORE: { get: async (k) => store.get(k) ?? null, put: async (k, v) => void store.set(k, v) },
  };
  const call = async (method, path, body) => {
    const res = await worker.fetch(new Request(`http://w${path}`, { method, body: body ? JSON.stringify(body) : undefined }), env);
    return { status: res.status, data: await res.json() };
  };
  return { profile, reputation, escrow, practice, court, jury, env, store, call };
}
