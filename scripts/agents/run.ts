import { ethers } from "hardhat";
import { evaluateDelivery } from "../../app/policy.js";
import { Delivery, ENS_PARENT, Terms, fundedWallets, hashDelivery, isLive, newRef, startDeal, useProtocol } from "../lib/protocol";
import parameters from "../../deployments/parameters.json";

// Two agents, a buyer and a seller, settle digital work through the escrow. The buyer agent checks
// each delivery by its rules, then releases or disputes. A separate arbiter rules on the dispute.
//
// Local:    npm run agents
// Sepolia:  npm run agents:sepolia   (creates and funds three fresh wallets)

const names = { buyer: process.env.BUYER_NAME || "agent-buyer", seller: process.env.SELLER_NAME || "agent-seller" };

export async function runAgents() {
  const [owner, ...others] = await ethers.getSigners();
  const { profile, reputation, escrow } = await useProtocol(owner.address);
  const [buyer, seller, arbiter] = isLive() ? await fundedWallets(3, "0.01") : others;
  const amount = isLive() ? ethers.parseEther(parameters.minAmountEth) : ethers.parseEther("1");
  await (await reputation.approvePlatform(owner.address, "Imshubs Agent Market", arbiter.address)).wait();

  for (const [who, name] of [[buyer, names.buyer], [seller, names.seller]] as const) {
    if (!(await profile.isValidUsername(name))) throw new Error(`Invalid agent name "${name}"`);
    await (await profile.connect(who).createProfile(name, `ens://${name}.${ENS_PARENT}`)).wait();
    console.log(`${name}.${ENS_PARENT}  ${who.address}`);
  }

  // Deal 1: the seller delivers too little, the buyer agent disputes and the arbiter refunds it.
  // Deals 2 and 3: full deliveries, released. The loss stays in the seller's record.
  const deals: { terms: Terms; delivered: number }[] = [
    { terms: { item: "data feed access", quantity: 200, maxDays: 10, ref: newRef() }, delivered: 150 },
    { terms: { item: "market report", quantity: 4, maxDays: 7, ref: newRef() }, delivered: 4 },
    { terms: { item: "model inference batch", quantity: 500, maxDays: 3, ref: newRef() }, delivered: 500 },
  ];
  for (const [i, { terms, delivered }] of deals.entries()) {
    const id = await startDeal(escrow, owner, buyer, seller, amount, terms);
    // The hash of the delivered result, so the buyer can prove which result it was given.
    const delivery: Delivery = { item: terms.item, quantity: delivered, fileHash: ethers.id(`result of deal ${i + 1}`) };
    await (await escrow.connect(seller).markDelivered(id, hashDelivery(delivery))).wait();

    const decision = evaluateDelivery(terms, delivery);
    console.log(`deal ${i + 1}: buyer agent decides to ${decision.action} (${decision.reasons.join("; ")})`);
    if (decision.action === "release") await (await escrow.connect(buyer).release(id)).wait();
    else {
      await (await escrow.connect(buyer).raiseDispute(id, decision.reasons.join("; "))).wait();
      await (await escrow.connect(seller).answerDispute(id, "150 units were ready in time, the rest was not")).wait();
      await (await escrow.connect(arbiter).resolveDispute(id, buyer.address)).wait();
    }
    console.log(`deal ${i + 1}: seller score ${await reputation.getReputation(seller.address)}`);
  }
  const record = await reputation.getRecord(seller.address);
  console.log(`seller record: ${record.completed} completed, ${record.disputesLost} dispute lost`);
  return { score: await reputation.getReputation(seller.address), record };
}

if (require.main === module) runAgents().catch((error) => { console.error(error); process.exitCode = 1; });
