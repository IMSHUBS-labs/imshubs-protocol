import { normalize } from "viem/ens";
import { parentName, publicClient, readJson, reputationAbi } from "./common";

// Resolves an agent's ENS name, reads its text records, then reads its live reputation
// from the Reputation contract named in those records. Nothing is hard-coded.
//
// Run: npm run ens:lookup -- tunde.imshubs.eth

async function main() {
  const name = process.argv[2] || `${readJson("sepolia-seeds.json").find((m: any) => m.role === "seller").name}.${parentName}`;
  const client = publicClient();
  const read = (key: string) => client.getEnsText({ name: normalize(name), key });

  const [role, agent, reputation, context] = await Promise.all([
    read("imshubs.role"),
    read("imshubs.address"),
    read("imshubs.reputation-contract"),
    read("agent-context"),
  ]);
  if (!agent || !reputation) throw new Error(`No Imshubs records found for ${name}`);

  const score = await client.readContract({
    address: reputation as `0x${string}`,
    abi: reputationAbi,
    functionName: "getReputation",
    args: [agent as `0x${string}`],
  });

  console.log(`Name:        ${name}`);
  console.log(`Role:        ${role}`);
  console.log(`Agent:       ${agent}`);
  console.log(`Context:     ${context}`);
  console.log(`Reputation contract: ${reputation}`);
  console.log(`Live portable score: ${score}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
