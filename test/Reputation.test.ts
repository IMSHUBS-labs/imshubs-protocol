import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { Outcome, deploy as base } from "./helpers/setup";

const ctx = ethers.id("context");
const none = ethers.ZeroAddress;

describe("Reputation", () => {
  async function deploy() {
    const f = await base();
    await f.reputation.setPlatformReporter(f.reporter.address, f.platform.address);
    const user = f.seller;
    const report = (outcome: number, counterparty = none, value = 0n) =>
      f.reputation.connect(f.reporter).recordOutcome(user.address, counterparty, f.platform.address, outcome, value, ctx);
    return { ...f, user, report };
  }

  it("records an outcome globally and per platform, and says who reported it", async () => {
    const { reputation, reporter, platform, otherPlatform, buyer, user, report } = await loadFixture(deploy);
    await expect(report(Outcome.Completed, buyer.address, 7n))
      .to.emit(reputation, "ReputationUpdated")
      .withArgs(user.address, platform.address, reporter.address, buyer.address, Outcome.Completed, 7n, ctx, 10);
    expect(await reputation.getReputation(user.address)).to.equal(10);
    expect(await reputation.getPlatformReputation(user.address, platform.address)).to.equal(10);
    expect(await reputation.getPlatformReputation(user.address, otherPlatform.address)).to.equal(0);
    const r = await reputation.getPlatformRecord(user.address, platform.address);
    expect([r.completed, r.counterparties, r.value]).to.deep.equal([1n, 1n, 7n]);
  });

  it("counts every kind of outcome", async () => {
    const { reputation, user, report } = await loadFixture(deploy);
    for (const o of [Outcome.Completed, Outcome.DisputeWon, Outcome.DisputeLost, Outcome.Defaulted]) await report(o);
    const r = await reputation.getRecord(user.address);
    expect([r.completed, r.disputesWon, r.disputesLost, r.defaulted]).to.deep.equal([1n, 1n, 1n, 1n]);
    expect(await reputation.getOutcomeCount(user.address)).to.equal(4);
  });

  it("never drops the score below zero, but always keeps the loss in the record", async () => {
    const { reputation, user, report } = await loadFixture(deploy);
    await report(Outcome.DisputeLost);
    expect(await reputation.getReputation(user.address)).to.equal(0);
    expect((await reputation.getRecord(user.address)).disputesLost).to.equal(1);
    for (let i = 0; i < 3; i++) await report(Outcome.Completed);
    await report(Outcome.Defaulted);
    expect(await reputation.getReputation(user.address)).to.equal(10);
  });

  it("caps the recorded value instead of failing", async () => {
    const { reputation, user, report } = await loadFixture(deploy);
    await report(Outcome.Completed, none, 5n);
    await report(Outcome.Completed, none, ethers.MaxUint256);
    expect((await reputation.getRecord(user.address)).value).to.equal(2n ** 96n - 1n);
    await expect(report(Outcome.Completed, none, 1n)).to.not.be.reverted;
  });

  it("counts a counterparty once overall and once per platform", async () => {
    const { reputation, reporter, platform, otherPlatform, buyer, stranger, user, report } = await loadFixture(deploy);
    await report(Outcome.Completed, buyer.address);
    await report(Outcome.Completed, buyer.address);
    await report(Outcome.Completed, stranger.address);
    await reputation.setPlatformReporter(reporter.address, otherPlatform.address);
    await reputation.connect(reporter).recordOutcome(user.address, buyer.address, otherPlatform.address, Outcome.Completed, 0, ctx);
    expect((await reputation.getRecord(user.address)).counterparties).to.equal(2);
    expect((await reputation.getPlatformRecord(user.address, platform.address)).counterparties).to.equal(2);
    expect((await reputation.getPlatformRecord(user.address, otherPlatform.address)).counterparties).to.equal(1);
  });

  it("rejects unknown reporters, unapproved platforms and self-reports", async () => {
    const { reputation, escrow, platform, stranger, user, report } = await loadFixture(deploy);
    await expect(
      reputation.connect(stranger).recordOutcome(user.address, none, platform.address, Outcome.Completed, 0, ctx)
    ).to.be.revertedWithCustomError(reputation, "NotReporter");
    await expect(report(Outcome.Completed, user.address)).to.be.revertedWithCustomError(reputation, "InvalidParties");
    await reputation.removePlatform(platform.address);
    await expect(report(Outcome.Completed)).to.be.revertedWithCustomError(reputation, "PlatformNotApproved");
    await expect(reputation.setPlatformReporter(stranger.address, platform.address)).to.be.revertedWithCustomError(reputation, "PlatformNotApproved");
    expect(await reputation.isProtocolReporter(await escrow.getAddress())).to.equal(true);
  });

  it("can revoke both kinds of reporter", async () => {
    const { reputation, reporter, report } = await loadFixture(deploy);
    await expect(reputation.setPlatformReporter(reporter.address, none)).to.emit(reputation, "PlatformReporterSet").withArgs(reporter.address, none);
    await expect(report(Outcome.Completed)).to.be.revertedWithCustomError(reputation, "NotReporter");
    await reputation.setProtocolReporter(reporter.address, true);
    await expect(report(Outcome.Completed)).to.not.be.reverted;
    await reputation.setProtocolReporter(reporter.address, false);
    await expect(report(Outcome.Completed)).to.be.revertedWithCustomError(reputation, "NotReporter");
  });

  it("lets the owner approve, change and remove platforms", async () => {
    const { reputation, platform, arbiter, otherArbiter } = await loadFixture(deploy);
    expect(await reputation.platformName(platform.address)).to.equal("Platform A");
    expect(await reputation.arbiterOf(platform.address)).to.equal(arbiter.address);
    await reputation.approvePlatform(platform.address, "Platform A2", otherArbiter.address);
    expect(await reputation.arbiterOf(platform.address)).to.equal(otherArbiter.address);
    await expect(reputation.removePlatform(platform.address)).to.emit(reputation, "PlatformRemoved").withArgs(platform.address);
    expect(await reputation.isPlatform(platform.address)).to.equal(false);
  });

  it("restricts administration to the owner and rejects bad settings", async () => {
    const { reputation, platform, stranger } = await loadFixture(deploy);
    const asStranger = reputation.connect(stranger);
    for (const attempt of [
      asStranger.approvePlatform(stranger.address, "x", platform.address),
      asStranger.removePlatform(platform.address),
      asStranger.setPlatformReporter(stranger.address, platform.address),
      asStranger.setProtocolReporter(stranger.address, true),
      asStranger.renounceOwnership(),
    ]) await expect(attempt).to.be.revertedWithCustomError(reputation, "OwnableUnauthorizedAccount");
    await expect(reputation.approvePlatform(none, "x", platform.address)).to.be.revertedWithCustomError(reputation, "ZeroAddress");
    await expect(reputation.approvePlatform(stranger.address, "x", stranger.address)).to.be.revertedWithCustomError(reputation, "InvalidArbiter");
    await expect(reputation.setPlatformReporter(none, platform.address)).to.be.revertedWithCustomError(reputation, "ZeroAddress");
    await expect(reputation.setProtocolReporter(none, true)).to.be.revertedWithCustomError(reputation, "ZeroAddress");
  });

  it("hands over ownership in two steps", async () => {
    const { reputation, stranger } = await loadFixture(deploy);
    await reputation.transferOwnership(stranger.address);
    await reputation.connect(stranger).acceptOwnership();
    expect(await reputation.owner()).to.equal(stranger.address);
  });
});
