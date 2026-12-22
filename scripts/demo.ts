import { ethers } from "hardhat";
import { Terms, deployProtocol, hashDelivery, newRef, startDeal } from "./lib/protocol";

// Local demo of the core idea: a user earns a record through a deal on one platform, and a second
// platform that has never seen them can read it.   Run with: npm run demo

async function main() {
  const [owner, studio, tradeNetwork, arbiter, buyer, designer] = await ethers.getSigners();
  const { reputation, escrow } = await deployProtocol(owner.address);
  await reputation.approvePlatform(studio.address, "Design Studio Platform", arbiter.address);

  const show = async (label: string) => {
    const r = await reputation.getRecord(designer.address);
    console.log(`${label}\n  score: ${await reputation.getReputation(designer.address)}\n  completed: ${r.completed}, lost: ${r.disputesLost + r.defaulted}, different partners: ${r.counterparties}\n`);
  };
  await show("1. Designer before any deal:");

  const terms: Terms = { item: "logo files", quantity: 3, maxDays: 10, ref: newRef() };
  const id = await startDeal(escrow, studio, buyer, designer, ethers.parseEther("2"), terms);
  console.log("2. The designer accepted and the buyer funded the escrow. The contract holds the money, not the platform.\n");

  const file = ethers.id("the delivered files");
  await escrow.connect(designer).markDelivered(id, hashDelivery({ item: terms.item, quantity: 3, fileHash: file }));
  await escrow.connect(buyer).release(id);
  console.log("3. The designer delivered, and the buyer checked the files and released the payment.\n");

  await show("4. The same designer, as the Trade Network sees them:");
  console.log(`The Trade Network (${tradeNetwork.address}) never worked with this designer and needed no approval to read this.`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
