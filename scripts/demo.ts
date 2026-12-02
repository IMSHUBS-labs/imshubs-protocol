import { ethers } from "hardhat";

// Local demo of the core idea: a user earns reputation through a deal on one platform,
// and a second platform that has never seen them can read it.
//
// Run with: npx hardhat run scripts/demo.ts

const DAY = 24 * 60 * 60;

async function main() {
  const [owner, marketplace, tradeNetwork, buyer, supplier] = await ethers.getSigners();

  const reputation = await ethers.deployContract("Reputation", [owner.address]);
  const escrow = await ethers.deployContract("Escrow", [await reputation.getAddress(), 3 * DAY]);
  await reputation.setReporter(await escrow.getAddress(), true);

  await reputation.approvePlatform(marketplace.address, "Supplier Marketplace");
  await reputation.approvePlatform(tradeNetwork.address, "Trade Network");

  const show = async (label: string) => {
    const global = await reputation.getReputation(supplier.address);
    const onMarketplace = await reputation.getPlatformReputation(supplier.address, marketplace.address);
    const onTradeNetwork = await reputation.getPlatformReputation(supplier.address, tradeNetwork.address);
    console.log(
      `${label}\n  portable score: ${global}\n  earned on Supplier Marketplace: ${onMarketplace}\n  earned on Trade Network: ${onTradeNetwork}\n`
    );
  };

  await show("1. Supplier before any deal:");

  // Supplier Marketplace opens a deal. The buyer funds it, then releases once satisfied.
  const terms = ethers.id("order-1042: 200 units, delivery in 10 days");
  const amount = ethers.parseEther("2");
  await escrow.connect(marketplace).createEscrow(buyer.address, supplier.address, amount, terms, 7 * DAY);
  await escrow.connect(buyer).fundEscrow(1, { value: amount });
  console.log("2. Buyer funded the escrow. Funds are held by the contract, not by the marketplace.\n");

  await escrow.connect(buyer).release(1);
  console.log("3. Buyer released the funds. Deal completed.\n");

  await show("4. Supplier after the deal, as the Trade Network sees them:");

  console.log(
    "The Trade Network never traded with this supplier, but it can read their portable score and decide how much to trust them."
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
