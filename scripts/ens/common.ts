import "dotenv/config";
import { createPublicClient, http } from "viem";
import { sepolia } from "viem/chains";
import * as fs from "fs";
import * as path from "path";

export const parentName = process.env.ENS_NAME || "imshubs.eth";

export function rpcUrl() {
  const url = process.env.SEPOLIA_RPC_URL;
  if (!url) throw new Error("Set SEPOLIA_RPC_URL in .env");
  return url;
}

// ENS_UNIVERSAL_RESOLVER is only needed when the names live on an older ENS deployment.
export function publicClient() {
  const address = process.env.ENS_UNIVERSAL_RESOLVER as `0x${string}` | undefined;
  const chain = address
    ? { ...sepolia, contracts: { ...sepolia.contracts, ensUniversalResolver: { ...sepolia.contracts.ensUniversalResolver, address } } }
    : sepolia;
  return createPublicClient({ chain, transport: http(rpcUrl()) });
}

export function readJson(file: string) {
  return JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "deployments", file), "utf8"));
}
