import "dotenv/config";
import { createPublicClient, http } from "viem";
import { sepolia } from "viem/chains";
import * as fs from "fs";
import * as path from "path";

export const parentName = process.env.ENS_NAME || "imshubs.eth";

export function publicClient() {
  const url = process.env.SEPOLIA_RPC_URL;
  if (!url) throw new Error("Set SEPOLIA_RPC_URL in .env");
  // ENS redeployed ENSv2 on Sepolia on 7 Dec 2026; our names live on the previous deployment.
  const address = (process.env.ENS_UNIVERSAL_RESOLVER || "0x24e1d8e068620b647ca097f961a61055f4f42d72") as `0x${string}`;
  const chain = { ...sepolia, contracts: { ...sepolia.contracts, ensUniversalResolver: { ...sepolia.contracts.ensUniversalResolver, address } } };
  return createPublicClient({ chain, transport: http(url) });
}

export function readJson(file: string) {
  return JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "deployments", file), "utf8"));
}

export const reputationAbi = [
  {
    type: "function",
    name: "getReputation",
    stateMutability: "view",
    inputs: [{ name: "user", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
] as const;
