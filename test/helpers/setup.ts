import { ethers } from "hardhat";

export const HOUR = 3600;
export const DAY = 24 * HOUR;
export const AMOUNT = ethers.parseEther("1");
export const MIN_AMOUNT = ethers.parseEther("0.001");
export const TERMS = ethers.id("terms-v1");
export const DELIVERY = ethers.id("delivery-v1");
export const DELIVERY_WINDOW = 5 * DAY;
export const RELEASE_WINDOW = 7 * DAY;
export const RESPONSE_WINDOW = 1 * DAY;
export const RESOLUTION_WINDOW = 3 * DAY;

// IEscrow.State and IReputation.Outcome
export const State = { Created: 0, Accepted: 1, Funded: 2, Delivered: 3, Disputed: 4, Completed: 5, Refunded: 6, Resolved: 7, Cancelled: 8 };
export const Outcome = { Completed: 0, DisputeWon: 1, DisputeLost: 2, Defaulted: 3 };

export async function deploy() {
  const [owner, platform, arbiter, otherPlatform, otherArbiter, buyer, seller, stranger, reporter] = await ethers.getSigners();

  const reputation = await ethers.deployContract("Reputation", [owner.address]);
  const escrow = await ethers.deployContract("Escrow", [
    await reputation.getAddress(), MIN_AMOUNT, RESPONSE_WINDOW, RESOLUTION_WINDOW,
  ]);

  await reputation.setProtocolReporter(await escrow.getAddress(), true);
  await reputation.approvePlatform(platform.address, "Platform A", arbiter.address);
  await reputation.approvePlatform(otherPlatform.address, "Platform B", otherArbiter.address);

  const open = async (b: { address: string } = buyer, s: { address: string } = seller, amount = AMOUNT) => {
    await escrow.connect(platform).createEscrow(b.address, s.address, amount, TERMS, DELIVERY_WINDOW, RELEASE_WINDOW);
    return (await escrow.nextEscrowId()) - 1n;
  };

  return { reputation, escrow, owner, platform, arbiter, otherPlatform, otherArbiter, buyer, seller, stranger, reporter, open };
}

export async function opened() {
  const base = await deploy();
  return { ...base, id: await base.open() };
}

export async function accepted() {
  const base = await opened();
  await base.escrow.connect(base.seller).acceptDeal(base.id);
  return base;
}

export async function funded() {
  const base = await accepted();
  await base.escrow.connect(base.buyer).fundEscrow(base.id, { value: AMOUNT });
  return base;
}

export async function delivered() {
  const base = await funded();
  await base.escrow.connect(base.seller).markDelivered(base.id, DELIVERY);
  return base;
}

export async function disputed() {
  const base = await delivered();
  await base.escrow.connect(base.buyer).raiseDispute(base.id, "nothing arrived");
  return base;
}

export async function answered() {
  const base = await disputed();
  await base.escrow.connect(base.seller).answerDispute(base.id, "it was sent");
  return base;
}
