import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { AMOUNT, DAY, DELIVERY, MIN_AMOUNT, Outcome, RESPONSE_WINDOW, deploy, disputed, funded, opened } from "./helpers/setup";

// Each test plays a dishonest user from the December 2026 review of v0.1. All of these worked
// against v0.1. They must keep failing.
describe("Attacks", () => {
  it("a seller who delivers nothing cannot win by claiming a perfect delivery", async () => {
    // The seller has marked a delivery that never happened, and the buyer has disputed it.
    const { escrow, platform, seller, buyer, arbiter, id } = await loadFixture(disputed);
    await escrow.connect(seller).answerDispute(id, "everything was delivered");
    // Nothing settles on the seller's word: not by the seller, not by the platform, not by waiting.
    await expect(escrow.connect(seller).resolveDispute(id, seller.address)).to.be.revertedWithCustomError(escrow, "NotArbiter");
    await expect(escrow.connect(platform).resolveDispute(id, seller.address)).to.be.revertedWithCustomError(escrow, "NotArbiter");
    await time.increase(3 * DAY);
    await expect(escrow.connect(seller).claimAfterDeadline(id)).to.be.revertedWithCustomError(escrow, "WrongState");
    // A person who has heard both sides decides.
    await expect(escrow.connect(arbiter).resolveDispute(id, buyer.address)).to.changeEtherBalance(buyer, AMOUNT);
  });

  it("nobody can touch the record of a seller who never agreed to a deal", async () => {
    const { escrow, reputation, buyer, seller, id } = await loadFixture(opened);
    await expect(escrow.connect(buyer).fundEscrow(id, { value: AMOUNT })).to.be.revertedWithCustomError(escrow, "WrongState");
    await expect(escrow.connect(buyer).raiseDispute(id, "x")).to.be.revertedWithCustomError(escrow, "WrongState");
    await expect(escrow.connect(buyer).reclaimUndelivered(id)).to.be.revertedWithCustomError(escrow, "WrongState");
    await escrow.connect(buyer).cancel(id);
    expect(await reputation.getOutcomeCount(seller.address)).to.equal(0);
  });

  it("a buyer cannot rush a ruling before the seller has had time to answer", async () => {
    const { escrow, arbiter, buyer, id } = await loadFixture(disputed);
    await expect(escrow.connect(arbiter).resolveDispute(id, buyer.address)).to.be.revertedWithCustomError(escrow, "AwaitingResponse");
    await time.increase(RESPONSE_WINDOW - 60);
    await expect(escrow.connect(arbiter).resolveDispute(id, buyer.address)).to.be.revertedWithCustomError(escrow, "AwaitingResponse");
  });

  it("two friendly wallets cannot raise a score for ever, and dust deals are refused", async () => {
    const { escrow, reputation, platform, buyer, seller, open } = await loadFixture(deploy);
    await expect(escrow.connect(platform).createEscrow(buyer.address, seller.address, 1n, DELIVERY, DAY, DAY))
      .to.be.revertedWithCustomError(escrow, "InvalidAmount");
    for (let i = 0; i < 10; i++) {
      const id = await open(buyer, seller, MIN_AMOUNT);
      await escrow.connect(seller).acceptDeal(id);
      await escrow.connect(buyer).fundEscrow(id, { value: MIN_AMOUNT });
      await escrow.connect(buyer).release(id);
    }
    // Ten deals, three of them scored. The record shows why: one single counterparty.
    expect(await reputation.getReputation(seller.address)).to.equal(30);
    const r = await reputation.getRecord(seller.address);
    expect([r.completed, r.counterparties]).to.deep.equal([10n, 1n]);
  });

  it("a reporter cannot write under another platform's name or choose its own points", async () => {
    const { reputation, platform, otherPlatform, seller, reporter } = await loadFixture(deploy);
    await reputation.setPlatformReporter(reporter.address, platform.address);
    const write = (p: string) =>
      reputation.connect(reporter).recordOutcome(seller.address, ethers.ZeroAddress, p, Outcome.Completed, ethers.MaxUint256, ethers.ZeroHash);
    await expect(write(otherPlatform.address)).to.be.revertedWithCustomError(reputation, "NotReporter");
    await write(platform.address);
    expect(await reputation.getReputation(seller.address)).to.equal(10);
  });

  it("a platform cannot trade in its own deals, judge them or name itself arbiter", async () => {
    const { escrow, reputation, platform, buyer } = await loadFixture(deploy);
    await expect(escrow.connect(platform).createEscrow(buyer.address, platform.address, AMOUNT, DELIVERY, DAY, DAY))
      .to.be.revertedWithCustomError(escrow, "InvalidParties");
    await expect(reputation.approvePlatform(platform.address, "Platform A", platform.address))
      .to.be.revertedWithCustomError(reputation, "InvalidArbiter");
  });

  it("changing the arbiter later does not change deals already open", async () => {
    const { escrow, reputation, platform, arbiter, stranger, buyer, id } = await loadFixture(disputed);
    await reputation.approvePlatform(platform.address, "Platform A", stranger.address);
    await time.increase(RESPONSE_WINDOW + 1);
    await expect(escrow.connect(stranger).resolveDispute(id, buyer.address)).to.be.revertedWithCustomError(escrow, "NotArbiter");
    await expect(escrow.connect(arbiter).resolveDispute(id, buyer.address)).to.emit(escrow, "DisputeResolved");
  });

  it("a seller who delivers nothing gets nothing when everyone else disappears", async () => {
    const { escrow, seller, buyer, id } = await loadFixture(funded);
    await time.increase(30 * DAY);
    await expect(escrow.connect(seller).claimAfterDeadline(id)).to.be.revertedWithCustomError(escrow, "WrongState");
    await expect(escrow.connect(seller).claimExpiredDispute(id)).to.be.revertedWithCustomError(escrow, "WrongState");
    await expect(escrow.connect(buyer).reclaimUndelivered(id)).to.changeEtherBalance(buyer, AMOUNT);
  });

  it("the registry's ownership cannot be thrown away", async () => {
    const { reputation, owner } = await loadFixture(deploy);
    await expect(reputation.renounceOwnership()).to.be.revertedWithCustomError(reputation, "CannotRenounce");
    expect(await reputation.owner()).to.equal(owner.address);
  });
});
