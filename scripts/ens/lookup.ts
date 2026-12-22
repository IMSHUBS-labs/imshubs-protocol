import { parseAbi } from "viem";
import { normalize } from "viem/ens";
import { REPUTATION_ABI } from "../../app/abi.js";
import { ENS_KEYS } from "../../app/rules.js";
import { parentName, publicClient, readJson } from "./common";

// Resolves a member's ENS name, then reads their live record from the Reputation contract named in
// the ENS records.   npm run ens:lookup -- tunde.imshubs.eth

async function main() {
  const name = normalize(process.argv[2] || `${readJson("sepolia-seeds.json").find((m: any) => m.role === "seller").name}.${parentName}`);
  const client = publicClient();
  const read = (key: string) => client.getEnsText({ name, key });
  const [address, role, member, reputation, about] = await Promise.all([
    client.getEnsAddress({ name }), read(ENS_KEYS.role), read(ENS_KEYS.address), read(ENS_KEYS.reputation), read(ENS_KEYS.about),
  ]);
  if (!member || !reputation) throw new Error(`No Imshubs records found for ${name}`);

  const abi = parseAbi(REPUTATION_ABI as readonly string[]) as any;
  const call = (functionName: string): Promise<any> => client.readContract({ address: reputation as `0x${string}`, abi, functionName, args: [member] });
  const [score, record] = await Promise.all([call("getReputation"), call("getRecord")]);
  console.log({ name, resolvesTo: address, member, role, about, reputation, score, record });
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
