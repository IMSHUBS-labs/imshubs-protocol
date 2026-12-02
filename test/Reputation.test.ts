import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";

describe("Reputation", () => {
  async function deploy() {
    const [owner, reporter, platformA, platformB, user, stranger] = await ethers.getSigners();
    const reputation = await ethers.deployContract("Reputation", [owner.address]);
    await reputation.setReporter(reporter.address, true);
    await reputation.approvePlatform(platformA.address, "Platform A");
    await reputation.approvePlatform(platformB.address, "Platform B");
    return { reputation, owner, reporter, platformA, platformB, user, stranger };
  }

  const ctx = ethers.id("context");

  it("records a positive outcome globally and per platform", async () => {
    const { reputation, reporter, platformA, user } = await loadFixture(deploy);
    await expect(reputation.connect(reporter).recordOutcome(user.address, platformA.address, 10, ctx))
      .to.emit(reputation, "ReputationUpdated")
      .withArgs(user.address, platformA.address, 10, ctx, 10);

    expect(await reputation.getReputation(user.address)).to.equal(10);
    expect(await reputation.getPlatformReputation(user.address, platformA.address)).to.equal(10);
    expect(await reputation.getOutcomeCount(user.address)).to.equal(1);
  });

  it("makes reputation earned on one platform visible across all platforms", async () => {
    const { reputation, reporter, platformA, platformB, user } = await loadFixture(deploy);
    await reputation.connect(reporter).recordOutcome(user.address, platformA.address, 25, ctx);

    // The global score is what platform B reads; the platform-specific score stays separate.
    expect(await reputation.getReputation(user.address)).to.equal(25);
    expect(await reputation.getPlatformReputation(user.address, platformB.address)).to.equal(0);
  });

  it("never lets a score drop below zero", async () => {
    const { reputation, reporter, platformA, user } = await loadFixture(deploy);
    await reputation.connect(reporter).recordOutcome(user.address, platformA.address, 5, ctx);
    await reputation.connect(reporter).recordOutcome(user.address, platformA.address, -20, ctx);
    expect(await reputation.getReputation(user.address)).to.equal(0);
    expect(await reputation.getPlatformReputation(user.address, platformA.address)).to.equal(0);
  });

  it("reduces a score by a negative delta when there is enough to lose", async () => {
    const { reputation, reporter, platformA, user } = await loadFixture(deploy);
    await reputation.connect(reporter).recordOutcome(user.address, platformA.address, 30, ctx);
    await reputation.connect(reporter).recordOutcome(user.address, platformA.address, -20, ctx);
    expect(await reputation.getReputation(user.address)).to.equal(10);
  });

  it("only accepts writes from authorised reporters", async () => {
    const { reputation, platformA, user, stranger } = await loadFixture(deploy);
    await expect(
      reputation.connect(stranger).recordOutcome(user.address, platformA.address, 10, ctx)
    ).to.be.revertedWithCustomError(reputation, "NotReporter");
  });

  it("only records against approved platforms", async () => {
    const { reputation, reporter, user, stranger } = await loadFixture(deploy);
    await expect(
      reputation.connect(reporter).recordOutcome(user.address, stranger.address, 10, ctx)
    ).to.be.revertedWithCustomError(reputation, "PlatformNotApproved");
  });

  it("lets the owner approve and remove platforms", async () => {
    const { reputation, platformA, stranger } = await loadFixture(deploy);
    expect(await reputation.isPlatform(platformA.address)).to.equal(true);
    expect(await reputation.platformName(platformA.address)).to.equal("Platform A");

    await expect(reputation.removePlatform(platformA.address))
      .to.emit(reputation, "PlatformRemoved")
      .withArgs(platformA.address);
    expect(await reputation.isPlatform(platformA.address)).to.equal(false);

    await expect(reputation.approvePlatform(stranger.address, "New"))
      .to.emit(reputation, "PlatformApproved")
      .withArgs(stranger.address, "New");
  });

  it("restricts administration to the owner", async () => {
    const { reputation, stranger } = await loadFixture(deploy);
    await expect(reputation.connect(stranger).approvePlatform(stranger.address, "x")).to.be.revertedWithCustomError(
      reputation,
      "OwnableUnauthorizedAccount"
    );
    await expect(reputation.connect(stranger).removePlatform(stranger.address)).to.be.revertedWithCustomError(
      reputation,
      "OwnableUnauthorizedAccount"
    );
    await expect(reputation.connect(stranger).setReporter(stranger.address, true)).to.be.revertedWithCustomError(
      reputation,
      "OwnableUnauthorizedAccount"
    );
  });

  it("rejects the zero address", async () => {
    const { reputation } = await loadFixture(deploy);
    await expect(reputation.approvePlatform(ethers.ZeroAddress, "x")).to.be.revertedWithCustomError(
      reputation,
      "ZeroAddress"
    );
    await expect(reputation.setReporter(ethers.ZeroAddress, true)).to.be.revertedWithCustomError(
      reputation,
      "ZeroAddress"
    );
  });

  it("can revoke a reporter", async () => {
    const { reputation, reporter, platformA, user } = await loadFixture(deploy);
    await reputation.setReporter(reporter.address, false);
    await expect(
      reputation.connect(reporter).recordOutcome(user.address, platformA.address, 10, ctx)
    ).to.be.revertedWithCustomError(reputation, "NotReporter");
  });

  it("hands over ownership in two steps", async () => {
    const { reputation, stranger } = await loadFixture(deploy);
    await reputation.transferOwnership(stranger.address);
    await reputation.connect(stranger).acceptOwnership();
    expect(await reputation.owner()).to.equal(stranger.address);
  });
});
