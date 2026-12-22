import { ethers, network } from "hardhat";
import { PRACTICE_PLATFORMS } from "../app/practice.js";
import { deploymentFile, isLive, readDeployment, writeDeployment } from "./lib/protocol";
import * as fs from "fs";

// Sets up the "See it move" demo: a second copy of Reputation that holds practice results only.
//   PLATFORM_ADDRESS=0x... npm run practice:sepolia
// PLATFORM_ADDRESS is the server's wallet. It can write for both sample platforms here, and has no
// such right on the real registry. Then run npm run app:config and deploy the server and the app.
async function main() {
  const { PLATFORM_ADDRESS: server } = process.env;
  if (!server || !ethers.isAddress(server)) throw new Error("Set PLATFORM_ADDRESS to the server's wallet address");
  const [owner] = await ethers.getSigners();
  const practiceBlock = await ethers.provider.getBlockNumber();
  const practice = await ethers.deployContract("Reputation", [owner.address]);
  await practice.waitForDeployment();
  await (await practice.setProtocolReporter(server, true)).wait();
  for (const p of Object.values(PRACTICE_PLATFORMS)) await (await practice.approvePlatform(p.address, p.name, ethers.ZeroAddress)).wait();

  const address = await practice.getAddress();
  console.log(`Practice registry ${address}\n  written by ${server}`);
  if (!isLive()) return;
  const file = `${network.name}.json`;
  writeDeployment(file, { ...(fs.existsSync(deploymentFile(file)) ? readDeployment(file) : {}), practice: address, practiceBlock });
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
