import { createWalletClient, http, parseAbi, toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { normalize, packetToBytes } from "viem/ens";
import { parentName, publicClient, readJson } from "./common";

// Writes text records for each agent's username name (for example tunde.<name>) into the parent name's resolver.
// ENSv2 serves subnames through the parent resolver, so no subname tokens are needed.
// The wallet in DEPLOYER_PRIVATE_KEY must be the account that registered the parent name.
//
// Run: npm run ens:set

const resolverAbi = parseAbi(["function setText(bytes name, string key, string value)"]);

async function main() {
  const key = process.env.DEPLOYER_PRIVATE_KEY;
  if (!key) throw new Error("Set DEPLOYER_PRIVATE_KEY in .env");
  const account = privateKeyToAccount(key.startsWith("0x") ? (key as `0x${string}`) : (`0x${key}` as `0x${string}`));
  const client = publicClient();
  const wallet = createWalletClient({ account, chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL) });

  const deployment = readJson("sepolia.json");
  const agents = readJson("sepolia-agents.json");

  const resolver = await client.getEnsResolver({ name: normalize(parentName) });
  console.log(`Parent name: ${parentName}`);
  console.log(`Resolver:    ${resolver}`);

  const roles: Record<string, { name: string; address: string }> = { buyer: agents.buyer, seller: agents.seller };

  for (const [role, { name, address }] of Object.entries(roles)) {
    const fullName = `${name}.${parentName}`;
    const dnsName = toHex(packetToBytes(normalize(fullName)));
    const records: Record<string, string> = {
      "agent-context": `${name}, an Imshubs ${role} agent. Settles deals through the Imshubs Escrow contract and earns portable reputation.`,
      "imshubs.role": role,
      "imshubs.username": name,
      "imshubs.profile-contract": deployment.profile,
      "imshubs.address": address,
      "imshubs.reputation-contract": deployment.reputation,
      "imshubs.escrow-contract": deployment.escrow,
      "imshubs.chain-id": "11155111",
    };
    for (const [recordKey, value] of Object.entries(records)) {
      const { request } = await client.simulateContract({
        account,
        address: resolver,
        abi: resolverAbi,
        functionName: "setText",
        args: [dnsName, recordKey, value],
      });
      const hash = await wallet.writeContract(request);
      await client.waitForTransactionReceipt({ hash });
      console.log(`${fullName}  ${recordKey} set (${hash})`);
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
