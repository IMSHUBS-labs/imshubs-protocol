import { ethers, network } from "hardhat";
import jury from "../deployments/jury.json";
import { deployJury, deployProtocol, writeDeployment } from "./lib/protocol";

// Deploys a separate copy of Imshubs whose disputes go to a Kleros jury, on a network where Kleros
// has a test court. The main deployment is not touched. See docs/jury.md first: Kleros may have to
// approve the connector before it can open cases.
//   PLATFORM_ADDRESS=0x... JURY_POLICY_URI=/ipfs/... npm run jury:arbitrum-sepolia

async function main() {
  const { PLATFORM_ADDRESS: platform, JURY_POLICY_URI: policy } = process.env;
  if (!platform || !ethers.isAddress(platform)) throw new Error("Set PLATFORM_ADDRESS to the wallet that opens deals");
  if (!policy?.startsWith("/ipfs/")) throw new Error("Set JURY_POLICY_URI to the published jury rules, starting with /ipfs/");
  const kleros = (jury.networks as Record<string, { chainId: string; court: string; evidence: string; templates: string }>)[network.name];
  if (!kleros) throw new Error(`No Kleros court is listed for ${network.name} in deployments/jury.json`);
  for (const [name, address] of [["court", kleros.court], ["evidence", kleros.evidence], ["template registry", kleros.templates]]) {
    if ((await ethers.provider.getCode(address)) === "0x") throw new Error(`No contract at the Kleros ${name} address ${address}`);
  }
  const [owner] = await ethers.getSigners();
  const deployBlock = await ethers.provider.getBlockNumber();
  const { profile, reputation, escrow } = await deployProtocol(owner.address, jury.resolutionWindowSeconds);
  const arbiter = await deployJury(escrow, kleros, policy);
  await (await reputation.approvePlatform(platform, "Imshubs jury test", await arbiter.getAddress())).wait();
  console.log(`One case costs ${ethers.formatEther(await arbiter.courtFee())} ETH now`);
  const result = {
    network: network.name, deployer: owner.address, deployBlock, profile: await profile.getAddress(), reputation: await reputation.getAddress(),
    escrow: await escrow.getAddress(), juryArbiter: await arbiter.getAddress(), platform,
  };
  console.log(result);
  writeDeployment(`${network.name}-jury.json`, result);
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
