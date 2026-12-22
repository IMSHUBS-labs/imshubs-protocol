import { ethers } from "hardhat";
import { useProtocol } from "./lib/protocol";

// Approves a platform and names the person who rules on its disputes. Run as the registry owner:
//   PLATFORM_ADDRESS=0x... ARBITER_ADDRESS=0x... npm run approve-platform:sepolia
// PLATFORM_NAME is optional. The arbiter has to be a different wallet from the platform. Run it
// again to change the arbiter: deals already open keep the one they started with.
async function main() {
  const { PLATFORM_ADDRESS: platform, ARBITER_ADDRESS: arbiter, PLATFORM_NAME: name = "Imshubs Demo" } = process.env;
  if (!platform || !ethers.isAddress(platform)) throw new Error("Set PLATFORM_ADDRESS to the platform's wallet address");
  if (!arbiter || !ethers.isAddress(arbiter)) throw new Error("Set ARBITER_ADDRESS to the wallet of the person who will rule on disputes");
  const [owner] = await ethers.getSigners();
  const { reputation } = await useProtocol(owner.address);
  await (await reputation.approvePlatform(platform, name, arbiter)).wait();
  console.log(`Approved "${name}"\n  platform ${platform}\n  arbiter  ${arbiter}`);
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
