import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";

// Two autonomous agents, a buyer and a seller, settle deals through the Escrow contract.
// A platform account (approved on Reputation) opens each deal. Reputation is recorded by Escrow.
//
// Local:    npx hardhat run scripts/agents/run.ts
// Sepolia:  npm run agents:sepolia   (uses deployments/sepolia.json, funds two fresh agent wallets)

const DAY = 24 * 60 * 60;

export interface AgentRunResult {
  buyer: string;
  seller: string;
  scoreAfterDeal: bigint;
  scoreAfterDispute: bigint;
}

export async function runAgents(): Promise<AgentRunResult> {
  const [owner] = await ethers.getSigners();
  const live = network.name !== "hardhat" && network.name !== "localhost";

  let reputation: any;
  let escrow: any;
  let buyer: any;
  let seller: any;
  let amount: bigint;

  if (live) {
    const file = path.join(__dirname, "..", "..", "deployments", `${network.name}.json`);
    const d = JSON.parse(fs.readFileSync(file, "utf8"));
    reputation = await ethers.getContractAt("Reputation", d.reputation);
    escrow = await ethers.getContractAt("Escrow", d.escrow);
    amount = ethers.parseEther("0.0005");
    buyer = ethers.Wallet.createRandom().connect(ethers.provider);
    seller = ethers.Wallet.createRandom().connect(ethers.provider);
    for (const agent of [buyer, seller]) {
      await (await owner.sendTransaction({ to: agent.address, value: ethers.parseEther("0.003") })).wait();
    }
    if (!(await reputation.isPlatform(owner.address))) {
      await (await reputation.approvePlatform(owner.address, "Imshubs Agent Market")).wait();
    }
  } else {
    const signers = await ethers.getSigners();
    buyer = signers[2];
    seller = signers[3];
    amount = ethers.parseEther("1");
    reputation = await ethers.deployContract("Reputation", [owner.address]);
    escrow = await ethers.deployContract("Escrow", [await reputation.getAddress(), 3 * DAY]);
    await reputation.setReporter(await escrow.getAddress(), true);
    await reputation.approvePlatform(owner.address, "Imshubs Agent Market");
  }

  console.log(`Buyer agent:  ${buyer.address}`);
  console.log(`Seller agent: ${seller.address}`);

  // Deals 1 and 2: the seller delivers, the buyer releases.
  for (const terms of ["deal 1: data feed access, 7 days", "deal 2: market report, weekly"]) {
    const id = await openDeal(escrow, owner, buyer, seller, amount, terms);
    await (await escrow.connect(buyer).fundEscrow(id, { value: amount })).wait();
    await (await escrow.connect(buyer).release(id)).wait();
    console.log(`Deal ${id} completed.`);
  }
  const scoreAfterDeal: bigint = await reputation.getReputation(seller.address);
  console.log(`Seller portable score after two completed deals: ${scoreAfterDeal}`);

  // Deal 3: the buyer disputes, the platform rules for the seller.
  const disputedId = await openDeal(escrow, owner, buyer, seller, amount, "deal 3: model inference batch");
  await (await escrow.connect(buyer).fundEscrow(disputedId, { value: amount })).wait();
  await (await escrow.connect(buyer).raiseDispute(disputedId, "output did not match terms")).wait();
  await (await escrow.connect(owner).resolveDispute(disputedId, seller.address)).wait();
  const scoreAfterDispute: bigint = await reputation.getReputation(seller.address);
  console.log(`Deal ${disputedId} disputed and resolved for the seller. Seller portable score: ${scoreAfterDispute}`);

  if (live) {
    const out = path.join(__dirname, "..", "..", "deployments", `${network.name}-agents.json`);
    fs.writeFileSync(out, JSON.stringify({ buyer: buyer.address, seller: seller.address }, null, 2) + "\n");
    console.log(`Agent addresses saved to deployments/${network.name}-agents.json`);
  }

  return { buyer: buyer.address, seller: seller.address, scoreAfterDeal, scoreAfterDispute };
}

async function openDeal(escrow: any, platform: any, buyer: any, seller: any, amount: bigint, terms: string) {
  const tx = await escrow
    .connect(platform)
    .createEscrow(buyer.address, seller.address, amount, ethers.id(terms), 7 * DAY);
  await tx.wait();
  return (await escrow.nextEscrowId()) - 1n;
}

if (require.main === module) {
  runAgents().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
