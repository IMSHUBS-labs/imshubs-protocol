import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";
import { Delivery, Terms, evaluateDelivery, hashTerms } from "./policy";

// Two autonomous agents, a buyer and a seller, settle deals through the Escrow contract.
// A platform account (approved on Reputation) opens each deal. Reputation is recorded by Escrow.
//
// Local:    npx hardhat run scripts/agents/run.ts
// Sepolia:  npm run agents:sepolia   (uses deployments/sepolia.json, funds two fresh agent wallets)

const DAY = 24 * 60 * 60;

// Agent usernames. They become the Profile username and the ENS name, for example tunde.imshubs.eth.
// Override with BUYER_NAME and SELLER_NAME. Lowercase letters, digits and hyphens, 3 to 32 characters.
const BUYER_NAME = process.env.BUYER_NAME || "amaka";
const SELLER_NAME = process.env.SELLER_NAME || "tunde";
const ENS_PARENT = process.env.ENS_NAME || "imshubs.eth";

export interface AgentRunResult {
  buyerName: string;
  sellerName: string;
  buyer: string;
  seller: string;
  scoreAfterDeal: bigint;
  scoreAfterDispute: bigint;
}

export async function runAgents(): Promise<AgentRunResult> {
  const [owner] = await ethers.getSigners();
  for (const name of [BUYER_NAME, SELLER_NAME]) {
    if (!/^[a-z0-9-]{3,32}$/.test(name)) throw new Error(`Invalid agent name "${name}"`);
  }
  const live = network.name !== "hardhat" && network.name !== "localhost";

  let profile: any;
  let reputation: any;
  let escrow: any;
  let buyer: any;
  let seller: any;
  let amount: bigint;

  if (live) {
    const file = path.join(__dirname, "..", "..", "deployments", `${network.name}.json`);
    const d = JSON.parse(fs.readFileSync(file, "utf8"));
    profile = await ethers.getContractAt("Profile", d.profile);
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
    profile = await ethers.deployContract("Profile");
    reputation = await ethers.deployContract("Reputation", [owner.address]);
    escrow = await ethers.deployContract("Escrow", [await reputation.getAddress(), 3 * DAY]);
    await reputation.setReporter(await escrow.getAddress(), true);
    await reputation.approvePlatform(owner.address, "Imshubs Agent Market");
  }

  // Each agent gets an Imshubs profile whose username is also its ENS label.
  await (await profile.connect(buyer).createProfile(BUYER_NAME, `ens://${BUYER_NAME}.${ENS_PARENT}`)).wait();
  await (await profile.connect(seller).createProfile(SELLER_NAME, `ens://${SELLER_NAME}.${ENS_PARENT}`)).wait();

  console.log(`Buyer agent:  ${BUYER_NAME}.${ENS_PARENT} (${buyer.address})`);
  console.log(`Seller agent: ${SELLER_NAME}.${ENS_PARENT} (${seller.address})`);

  // The buyer agent checks each delivery against the agreed terms, then releases or disputes.
  // Deal 1: the seller short-delivers, the buyer agent disputes and the platform refunds the buyer.
  // Deals 2 and 3: honest deliveries, released. The seller rebuilds its reputation.
  const scenarios: { label: string; terms: Terms; delivered: { quantity: number; days: number } }[] = [
    { label: "deal 1", terms: { item: "data feed access", quantity: 200, maxDays: 10 }, delivered: { quantity: 150, days: 8 } },
    { label: "deal 2", terms: { item: "market report", quantity: 4, maxDays: 7 }, delivered: { quantity: 4, days: 5 } },
    { label: "deal 3", terms: { item: "model inference batch", quantity: 500, maxDays: 3 }, delivered: { quantity: 500, days: 2 } },
  ];

  let scoreAfterDispute = 0n;
  for (const scenario of scenarios) {
    const termsHash = hashTerms(scenario.terms);
    const dealId = await openDeal(escrow, owner, buyer, seller, amount, termsHash);
    await (await escrow.connect(buyer).fundEscrow(dealId, { value: amount })).wait();

    const delivery: Delivery = { item: scenario.terms.item, ...scenario.delivered, termsHash };
    const decision = evaluateDelivery(scenario.terms, delivery);
    console.log(`${scenario.label}: buyer agent decides to ${decision.action} (${decision.reasons.join("; ")})`);

    if (decision.action === "release") {
      await (await escrow.connect(buyer).release(dealId)).wait();
    } else {
      await (await escrow.connect(buyer).raiseDispute(dealId, decision.reasons.join("; "))).wait();
      await (await escrow.connect(owner).resolveDispute(dealId, buyer.address)).wait();
      scoreAfterDispute = await reputation.getReputation(seller.address);
    }
    console.log(`${scenario.label}: seller portable score ${await reputation.getReputation(seller.address)}`);
  }
  const scoreAfterDeal: bigint = await reputation.getReputation(seller.address);

  if (live) {
    const out = path.join(__dirname, "..", "..", "deployments", `${network.name}-agents.json`);
    fs.writeFileSync(out, JSON.stringify(
        { buyer: { name: BUYER_NAME, address: buyer.address }, seller: { name: SELLER_NAME, address: seller.address } },
        null,
        2
      ) + "\n");
    console.log(`Agent addresses saved to deployments/${network.name}-agents.json`);
  }

  return { buyerName: BUYER_NAME, sellerName: SELLER_NAME, buyer: buyer.address, seller: seller.address, scoreAfterDeal, scoreAfterDispute };
}

async function openDeal(escrow: any, platform: any, buyer: any, seller: any, amount: bigint, termsHash: string) {
  const tx = await escrow
    .connect(platform)
    .createEscrow(buyer.address, seller.address, amount, termsHash, 7 * DAY);
  await tx.wait();
  return (await escrow.nextEscrowId()) - 1n;
}

if (require.main === module) {
  runAgents().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
