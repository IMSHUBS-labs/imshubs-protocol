import { ethers, network } from "hardhat";
import { deployProtocol, writeDeployment } from "./lib/protocol";

// Deploys Profile, Reputation and Escrow, connects them, and records the addresses under
// deployments/<network>.json. The settings are in deployments/parameters.json.
// Next: scripts/approve-platform.ts, then npm run app:config. See docs/deploy-app.md.

async function main() {
  const [deployer] = await ethers.getSigners();
  console.log(`Network:  ${network.name}\nDeployer: ${deployer.address}`);
  const deployBlock = await ethers.provider.getBlockNumber();
  const { profile, reputation, escrow } = await deployProtocol(deployer.address);
  const result = {
    network: network.name,
    deployer: deployer.address,
    deployBlock,
    profile: await profile.getAddress(),
    reputation: await reputation.getAddress(),
    escrow: await escrow.getAddress(),
  };
  console.log(result);
  writeDeployment(`${network.name}.json`, result);
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
