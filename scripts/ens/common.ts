import "dotenv/config";
import { createPublicClient, http } from "viem";
import { sepolia } from "viem/chains";
import * as fs from "fs";
import * as path from "path";

export const parentName = process.env.ENS_NAME || "imshubs.eth";

export function publicClient() {
  const url = process.env.SEPOLIA_RPC_URL;
  if (!url) throw new Error("Set SEPOLIA_RPC_URL in .env");
  return createPublicClient({ chain: sepolia, transport: http(url) });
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
