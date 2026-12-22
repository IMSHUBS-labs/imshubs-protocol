import { createWalletClient, encodeFunctionData, http, parseAbi, toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { normalize, packetToBytes } from "viem/ens";
import { memberRecords } from "../../app/rules.js";
import { parentName, publicClient, readJson, rpcUrl } from "./common";

// Writes the address and text records for every demo account under the parent name. It can be run
// again at any time, for example after a new contract deployment or when ENS resets its testnet.
// DEPLOYER_PRIVATE_KEY must be the account that registered the parent name.
//   npm run ens:set

const abi = parseAbi([
  "function setText(bytes name, string key, string value)",
  "function setAddress(bytes name, uint256 coinType, bytes addressBytes)",
  "function multicall(bytes[] data) returns (bytes[])",
]);

async function main() {
  const key = process.env.DEPLOYER_PRIVATE_KEY;
  if (!key) throw new Error("Set DEPLOYER_PRIVATE_KEY in .env");
  const account = privateKeyToAccount((key.startsWith("0x") ? key : `0x${key}`) as `0x${string}`);
  const client = publicClient();
  const wallet = createWalletClient({ account, chain: sepolia, transport: http(rpcUrl()) });

  const { profile, reputation, escrow } = readJson("sepolia.json");
  const members: { name: string; role: string; address: `0x${string}` }[] = readJson("sepolia-seeds.json");
  const resolver = await client.getEnsResolver({ name: normalize(parentName) });
  console.log(`Parent name: ${parentName}\nResolver:    ${resolver}`);

  for (const { name: username, role, address } of members) {
    const full = `${username}.${parentName}`;
    const name = toHex(packetToBytes(normalize(full)));
    const records = memberRecords({ username, role, address, profile, reputation, escrow, chainId: sepolia.id });
    const calls = [
      encodeFunctionData({ abi, functionName: "setAddress", args: [name, 60n, address] }),
      ...Object.entries(records).map(([k, v]) => encodeFunctionData({ abi, functionName: "setText", args: [name, k, String(v)] })),
    ];
    const { request } = await client.simulateContract({ account, address: resolver, abi, functionName: "multicall", args: [calls] });
    const hash = await wallet.writeContract(request);
    await client.waitForTransactionReceipt({ hash });
    console.log(`${full} set (${hash})`);
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
