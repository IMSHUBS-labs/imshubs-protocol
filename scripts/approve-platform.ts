import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";

// Approves the marketplace server's wallet as a platform. Run once, as the contract owner:
//   PLATFORM_ADDRESS=0x... npm run approve-platform:sepolia
async function main() {
  const address = process.env.PLATFORM_ADDRESS;
  if (!address || !ethers.isAddress(address)) throw new Error("Set PLATFORM_ADDRESS to the server wallet address");
  const d = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "deployments", `${network.name}.json`), "utf8"));
  const reputation = await ethers.getContractAt("Reputation", d.reputation);
  await (await reputation.approvePlatform(address, "Imshubs Marketplace")).wait();
  console.log(`Approved ${address} as a platform on ${network.name}`);
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
