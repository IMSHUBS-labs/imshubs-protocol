import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";

// Deploys Profile, Reputation and Escrow, wires Escrow in as a reporter, and records the
// addresses under deployments/<network>.json.
//
// Optional: set APPROVED_PLATFORMS to a comma separated list of name:address pairs
// (for example "Market A:0xabc...,Trade B:0xdef...") to approve platforms at deploy time.

const DISPUTE_RESOLUTION_WINDOW = 3 * 24 * 60 * 60; // 3 days

async function main() {
  const [deployer] = await ethers.getSigners();
  console.log(`Network:  ${network.name}`);
  console.log(`Deployer: ${deployer.address}`);

  const profile = await ethers.deployContract("Profile");
  await profile.waitForDeployment();

  const reputation = await ethers.deployContract("Reputation", [deployer.address]);
  await reputation.waitForDeployment();

  const escrow = await ethers.deployContract("Escrow", [await reputation.getAddress(), DISPUTE_RESOLUTION_WINDOW]);
  await escrow.waitForDeployment();

  await (await reputation.setReporter(await escrow.getAddress(), true)).wait();

  const platforms = (process.env.APPROVED_PLATFORMS || "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);

  for (const entry of platforms) {
    const idx = entry.lastIndexOf(":");
    const name = entry.slice(0, idx);
    const address = entry.slice(idx + 1);
    await (await reputation.approvePlatform(address, name)).wait();
    console.log(`Approved platform ${name} (${address})`);
  }

  const result = {
    network: network.name,
    deployer: deployer.address,
    profile: await profile.getAddress(),
    reputation: await reputation.getAddress(),
    escrow: await escrow.getAddress(),
  };

  console.log(result);

  const dir = path.join(__dirname, "..", "deployments");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${network.name}.json`), JSON.stringify(result, null, 2) + "\n");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
