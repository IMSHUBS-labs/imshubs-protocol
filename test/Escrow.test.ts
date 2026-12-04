import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-toolbox/network-helpers";

const HOUR = 3600;
const DAY = 24 * HOUR;
const AMOUNT = ethers.parseEther("1");
const TERMS = ethers.id("terms-v1");

// IEscrow.State
const State = { Created: 0, Funded: 1, Completed: 2, Disputed: 3, Resolved: 4, Cancelled: 5 };

describe("Escrow", () => {
  async function deploy() {
    const [owner, platform, otherPlatform, buyer, seller, stranger] = await ethers.getSigners();

    const reputation = await ethers.deployContract("Reputation", [owner.address]);
    const escrow = await ethers.deployContract("Escrow", [await reputation.getAddress(), 3 * DAY]);

    await reputation.setReporter(await escrow.getAddress(), true);
    await reputation.approvePlatform(platform.address, "Platform A");
    await reputation.approvePlatform(otherPlatform.address, "Platform B");

    return { reputation, escrow, owner, platform, otherPlatform, buyer, seller, stranger };
  }

  async function opened() {
    const base = await deploy();
    const { escrow, platform, buyer, seller } = base;
    await escrow.connect(platform).createEscrow(buyer.address, seller.address, AMOUNT, TERMS, 7 * DAY);
    return { ...base, id: 1n };
  }

  async function funded() {
    const base = await opened();
    await base.escrow.connect(base.buyer).fundEscrow(base.id, { value: AMOUNT });
    return base;
  }

  async function disputed() {
    const base = await funded();
    await base.escrow.connect(base.buyer).raiseDispute(base.id, "item not as described");
    return base;
  }

  describe("creating", () => {
    it("lets an approved platform open a deal", async () => {
      const { escrow, platform, buyer, seller } = await loadFixture(deploy);
      await expect(escrow.connect(platform).createEscrow(buyer.address, seller.address, AMOUNT, TERMS, 7 * DAY))
        .to.emit(escrow, "EscrowCreated")
        .withArgs(1n, platform.address, buyer.address, seller.address, AMOUNT, TERMS);

      const deal = await escrow.getDeal(1);
      expect(deal.platform).to.equal(platform.address);
      expect(deal.buyer).to.equal(buyer.address);
      expect(deal.seller).to.equal(seller.address);
      expect(deal.amount).to.equal(AMOUNT);
      expect(deal.state).to.equal(State.Created);
    });

    it("rejects callers that are not approved platforms", async () => {
      const { escrow, stranger, buyer, seller } = await loadFixture(deploy);
      await expect(
        escrow.connect(stranger).createEscrow(buyer.address, seller.address, AMOUNT, TERMS, 7 * DAY)
      ).to.be.revertedWithCustomError(escrow, "NotApprovedPlatform");
    });

    it("rejects invalid parties, amounts and windows", async () => {
      const { escrow, platform, buyer, seller } = await loadFixture(deploy);
      await expect(
        escrow.connect(platform).createEscrow(buyer.address, buyer.address, AMOUNT, TERMS, 7 * DAY)
      ).to.be.revertedWithCustomError(escrow, "InvalidParties");
      await expect(
        escrow.connect(platform).createEscrow(ethers.ZeroAddress, seller.address, AMOUNT, TERMS, 7 * DAY)
      ).to.be.revertedWithCustomError(escrow, "InvalidParties");
      await expect(
        escrow.connect(platform).createEscrow(buyer.address, ethers.ZeroAddress, AMOUNT, TERMS, 7 * DAY)
      ).to.be.revertedWithCustomError(escrow, "InvalidParties");
      await expect(
        escrow.connect(platform).createEscrow(buyer.address, seller.address, 0, TERMS, 7 * DAY)
      ).to.be.revertedWithCustomError(escrow, "InvalidAmount");
      await expect(
        escrow.connect(platform).createEscrow(buyer.address, seller.address, AMOUNT, TERMS, 60)
      ).to.be.revertedWithCustomError(escrow, "InvalidWindow");
    });

    it("validates constructor arguments", async () => {
      const { reputation } = await loadFixture(deploy);
      const factory = await ethers.getContractFactory("Escrow");
      await expect(factory.deploy(ethers.ZeroAddress, 3 * DAY)).to.be.revertedWithCustomError(factory, "InvalidParties");
      await expect(factory.deploy(await reputation.getAddress(), 60)).to.be.revertedWithCustomError(
        factory,
        "InvalidWindow"
      );
    });

    it("reverts for unknown deals", async () => {
      const { escrow } = await loadFixture(deploy);
      await expect(escrow.getDeal(99)).to.be.revertedWithCustomError(escrow, "UnknownEscrow");
    });
  });

  describe("funding and cancelling", () => {
    it("takes the exact amount from the buyer and starts the release clock", async () => {
      const { escrow, buyer, id } = await loadFixture(opened);
      await expect(escrow.connect(buyer).fundEscrow(id, { value: AMOUNT })).to.emit(escrow, "EscrowFunded");

      const deal = await escrow.getDeal(id);
      expect(deal.state).to.equal(State.Funded);
      expect(deal.releaseDeadline).to.be.gt(0);
      expect(await ethers.provider.getBalance(await escrow.getAddress())).to.equal(AMOUNT);
    });

    it("rejects funding from anyone but the buyer, or with the wrong amount", async () => {
      const { escrow, seller, buyer, id } = await loadFixture(opened);
      await expect(escrow.connect(seller).fundEscrow(id, { value: AMOUNT })).to.be.revertedWithCustomError(
        escrow,
        "NotBuyer"
      );
      await expect(escrow.connect(buyer).fundEscrow(id, { value: AMOUNT - 1n })).to.be.revertedWithCustomError(
        escrow,
        "WrongFundingAmount"
      );
    });

    it("rejects funding twice", async () => {
      const { escrow, buyer, id } = await loadFixture(funded);
      await expect(escrow.connect(buyer).fundEscrow(id, { value: AMOUNT })).to.be.revertedWithCustomError(
        escrow,
        "WrongState"
      );
    });

    it("lets the buyer or the platform cancel an unfunded deal", async () => {
      const { escrow, buyer, id } = await loadFixture(opened);
      await expect(escrow.connect(buyer).cancel(id)).to.emit(escrow, "EscrowCancelled").withArgs(id);
      expect((await escrow.getDeal(id)).state).to.equal(State.Cancelled);

      const again = await loadFixture(opened);
      await again.escrow.connect(again.platform).cancel(again.id);
      expect((await again.escrow.getDeal(again.id)).state).to.equal(State.Cancelled);
    });

    it("blocks cancelling by outsiders or after funding", async () => {
      const { escrow, stranger, id } = await loadFixture(opened);
      await expect(escrow.connect(stranger).cancel(id)).to.be.revertedWithCustomError(escrow, "NotParty");

      const f = await loadFixture(funded);
      await expect(f.escrow.connect(f.buyer).cancel(f.id)).to.be.revertedWithCustomError(f.escrow, "WrongState");
    });
  });

  describe("releasing", () => {
    it("pays the seller and raises both reputations", async () => {
      const { escrow, reputation, buyer, seller, id } = await loadFixture(funded);
      const before = await ethers.provider.getBalance(seller.address);

      await expect(escrow.connect(buyer).release(id)).to.emit(escrow, "EscrowReleased").withArgs(id);

      expect(await ethers.provider.getBalance(seller.address)).to.equal(before + AMOUNT);
      expect((await escrow.getDeal(id)).state).to.equal(State.Completed);
      expect(await reputation.getReputation(buyer.address)).to.equal(10);
      expect(await reputation.getReputation(seller.address)).to.equal(10);
    });

    it("only lets the buyer release", async () => {
      const { escrow, seller, stranger, id } = await loadFixture(funded);
      await expect(escrow.connect(seller).release(id)).to.be.revertedWithCustomError(escrow, "NotBuyer");
      await expect(escrow.connect(stranger).release(id)).to.be.revertedWithCustomError(escrow, "NotBuyer");
    });

    it("cannot release an unfunded or already settled deal", async () => {
      const o = await loadFixture(opened);
      await expect(o.escrow.connect(o.buyer).release(o.id)).to.be.revertedWithCustomError(o.escrow, "WrongState");

      const f = await loadFixture(funded);
      await f.escrow.connect(f.buyer).release(f.id);
      await expect(f.escrow.connect(f.buyer).release(f.id)).to.be.revertedWithCustomError(f.escrow, "WrongState");
    });

    it("still settles if the platform was removed mid-deal, without recording reputation", async () => {
      const { escrow, reputation, buyer, seller, platform, id } = await loadFixture(funded);
      await reputation.removePlatform(platform.address);

      const before = await ethers.provider.getBalance(seller.address);
      await escrow.connect(buyer).release(id);

      expect(await ethers.provider.getBalance(seller.address)).to.equal(before + AMOUNT);
      expect(await reputation.getReputation(seller.address)).to.equal(0);
    });
  });

  describe("claiming after the deadline", () => {
    it("lets the seller collect once the buyer has gone quiet", async () => {
      const { escrow, reputation, buyer, seller, id } = await loadFixture(funded);
      await time.increase(7 * DAY + 1);

      const before = await ethers.provider.getBalance(seller.address);
      const tx = await escrow.connect(seller).claimAfterDeadline(id);
      const receipt = await tx.wait();
      const gas = receipt!.gasUsed * receipt!.gasPrice;

      expect(await ethers.provider.getBalance(seller.address)).to.equal(before + AMOUNT - gas);
      expect(await reputation.getReputation(seller.address)).to.equal(10);
      expect(await reputation.getReputation(buyer.address)).to.equal(10);
    });

    it("is blocked before the deadline and for non-sellers", async () => {
      const { escrow, seller, buyer, id } = await loadFixture(funded);
      await expect(escrow.connect(seller).claimAfterDeadline(id)).to.be.revertedWithCustomError(
        escrow,
        "DeadlineNotReached"
      );
      await time.increase(7 * DAY + 1);
      await expect(escrow.connect(buyer).claimAfterDeadline(id)).to.be.revertedWithCustomError(escrow, "NotSeller");
    });
  });

  describe("disputes", () => {
    it("lets the buyer dispute before the deadline", async () => {
      const { escrow, buyer, id } = await loadFixture(funded);
      await expect(escrow.connect(buyer).raiseDispute(id, "late")).to.emit(escrow, "DisputeRaised");
      const deal = await escrow.getDeal(id);
      expect(deal.state).to.equal(State.Disputed);
      expect(deal.disputeDeadline).to.be.gt(0);
    });

    it("stops the buyer from disputing after the deadline, but not the seller", async () => {
      const { escrow, buyer, seller, id } = await loadFixture(funded);
      await time.increase(7 * DAY + 1);
      await expect(escrow.connect(buyer).raiseDispute(id, "late")).to.be.revertedWithCustomError(
        escrow,
        "DeadlinePassed"
      );
      await expect(escrow.connect(seller).raiseDispute(id, "buyer unresponsive")).to.emit(escrow, "DisputeRaised");
    });

    it("rejects disputes from outsiders or on deals that are not funded", async () => {
      const { escrow, stranger, id } = await loadFixture(funded);
      await expect(escrow.connect(stranger).raiseDispute(id, "x")).to.be.revertedWithCustomError(escrow, "NotParty");

      const o = await loadFixture(opened);
      await expect(o.escrow.connect(o.buyer).raiseDispute(o.id, "x")).to.be.revertedWithCustomError(
        o.escrow,
        "WrongState"
      );
    });

    it("resolves for the buyer: refund, winner up, loser down", async () => {
      const { escrow, reputation, platform, buyer, seller, id } = await loadFixture(disputed);
      // Give both sides some history so the penalty is visible.
      await reputation.setReporter((await ethers.getSigners())[0].address, true);
      await reputation.recordOutcome(seller.address, platform.address, 30, ethers.id("history"));

      const before = await ethers.provider.getBalance(buyer.address);
      await expect(escrow.connect(platform).resolveDispute(id, buyer.address))
        .to.emit(escrow, "DisputeResolved")
        .withArgs(id, buyer.address);

      expect(await ethers.provider.getBalance(buyer.address)).to.equal(before + AMOUNT);
      expect(await reputation.getReputation(buyer.address)).to.equal(5);
      expect(await reputation.getReputation(seller.address)).to.equal(10); // 30 - 20
      expect((await escrow.getDeal(id)).state).to.equal(State.Resolved);
    });

    it("resolves for the seller", async () => {
      const { escrow, reputation, platform, seller, id } = await loadFixture(disputed);
      const before = await ethers.provider.getBalance(seller.address);
      await escrow.connect(platform).resolveDispute(id, seller.address);
      expect(await ethers.provider.getBalance(seller.address)).to.equal(before + AMOUNT);
      expect(await reputation.getReputation(seller.address)).to.equal(5);
    });

    it("only lets the deal's own platform resolve, and only to a party", async () => {
      const { escrow, otherPlatform, platform, stranger, buyer, id } = await loadFixture(disputed);
      await expect(escrow.connect(otherPlatform).resolveDispute(id, buyer.address)).to.be.revertedWithCustomError(
        escrow,
        "NotDealPlatform"
      );
      await expect(escrow.connect(platform).resolveDispute(id, stranger.address)).to.be.revertedWithCustomError(
        escrow,
        "InvalidWinner"
      );
    });

    it("cannot resolve a deal that is not disputed", async () => {
      const { escrow, platform, buyer, id } = await loadFixture(funded);
      await expect(escrow.connect(platform).resolveDispute(id, buyer.address)).to.be.revertedWithCustomError(
        escrow,
        "WrongState"
      );
    });

    it("splits the funds evenly if the platform never resolves, with no reputation change", async () => {
      const { escrow, reputation, buyer, seller, id } = await loadFixture(disputed);
      await time.increase(3 * DAY + 1);

      const sellerBefore = await ethers.provider.getBalance(seller.address);
      await expect(escrow.connect(seller).claimExpiredDispute(id)).to.emit(escrow, "DisputeExpired");

      // Seller paid gas, so check the buyer got their half and the seller's balance rose by about half.
      expect(await ethers.provider.getBalance(seller.address)).to.be.gt(sellerBefore + AMOUNT / 2n - ethers.parseEther("0.01"));
      expect(await reputation.getReputation(buyer.address)).to.equal(0);
      expect(await reputation.getReputation(seller.address)).to.equal(0);
      expect((await escrow.getDeal(id)).state).to.equal(State.Resolved);
    });

    it("gives the odd unit to the buyer when the amount does not split evenly", async () => {
      const { escrow, platform, buyer, seller } = await loadFixture(deploy);
      await escrow.connect(platform).createEscrow(buyer.address, seller.address, 3n, TERMS, 7 * DAY);
      await escrow.connect(buyer).fundEscrow(1, { value: 3n });
      await escrow.connect(buyer).raiseDispute(1, "x");
      await time.increase(3 * DAY + 1);

      const buyerBefore = await ethers.provider.getBalance(buyer.address);
      const sellerBefore = await ethers.provider.getBalance(seller.address);
      await escrow.connect(seller).claimExpiredDispute(1);
      expect(await ethers.provider.getBalance(buyer.address)).to.equal(buyerBefore + 2n);
      expect(await ethers.provider.getBalance(seller.address)).to.be.gt(sellerBefore - ethers.parseEther("0.01"));
    });

    it("blocks the expired-dispute split early or for outsiders", async () => {
      const { escrow, buyer, stranger, id } = await loadFixture(disputed);
      await expect(escrow.connect(buyer).claimExpiredDispute(id)).to.be.revertedWithCustomError(
        escrow,
        "DeadlineNotReached"
      );
      await time.increase(3 * DAY + 1);
      await expect(escrow.connect(stranger).claimExpiredDispute(id)).to.be.revertedWithCustomError(
        escrow,
        "NotParty"
      );
    });

    it("cannot split a deal that is not disputed", async () => {
      const { escrow, buyer, id } = await loadFixture(funded);
      await expect(escrow.connect(buyer).claimExpiredDispute(id)).to.be.revertedWithCustomError(escrow, "WrongState");
    });
  });

  describe("hostile recipients", () => {
    it("defers the payout instead of blocking settlement when the seller rejects ETH", async () => {
      const { escrow, platform, buyer } = await loadFixture(deploy);
      const rejecter = await ethers.deployContract("RejectingReceiver");
      const rejecterAddress = await rejecter.getAddress();

      await escrow.connect(platform).createEscrow(buyer.address, rejecterAddress, AMOUNT, TERMS, 7 * DAY);
      await escrow.connect(buyer).fundEscrow(1, { value: AMOUNT });

      await expect(escrow.connect(buyer).release(1))
        .to.emit(escrow, "PayoutDeferred")
        .withArgs(rejecterAddress, AMOUNT);
      expect(await escrow.pendingWithdrawals(rejecterAddress)).to.equal(AMOUNT);

      // Once the recipient is willing to receive, the funds can be withdrawn.
      await rejecter.setAccepting(true);
      await expect(rejecter.withdrawFrom(await escrow.getAddress())).to.not.be.reverted;
      expect(await escrow.pendingWithdrawals(rejecterAddress)).to.equal(0);
      expect(await ethers.provider.getBalance(rejecterAddress)).to.equal(AMOUNT);
    });

    it("reverts a withdrawal that still cannot be delivered, keeping the credit", async () => {
      const { escrow, platform, buyer } = await loadFixture(deploy);
      const rejecter = await ethers.deployContract("RejectingReceiver");
      const rejecterAddress = await rejecter.getAddress();

      await escrow.connect(platform).createEscrow(buyer.address, rejecterAddress, AMOUNT, TERMS, 7 * DAY);
      await escrow.connect(buyer).fundEscrow(1, { value: AMOUNT });
      await escrow.connect(buyer).release(1);

      await expect(rejecter.withdrawFrom(await escrow.getAddress())).to.be.revertedWith("withdraw failed");
      expect(await escrow.pendingWithdrawals(rejecterAddress)).to.equal(AMOUNT);
    });

    it("has nothing to withdraw by default", async () => {
      const { escrow, stranger } = await loadFixture(deploy);
      await expect(escrow.connect(stranger).withdraw()).to.be.revertedWithCustomError(escrow, "NothingToWithdraw");
    });
  });

  describe("portable reputation end to end", () => {
    it("lets a user carry what they earned on one platform to another", async () => {
      const { escrow, reputation, platform, otherPlatform, buyer, seller } = await loadFixture(deploy);

      // Deal completes on platform A.
      await escrow.connect(platform).createEscrow(buyer.address, seller.address, AMOUNT, TERMS, 7 * DAY);
      await escrow.connect(buyer).fundEscrow(1, { value: AMOUNT });
      await escrow.connect(buyer).release(1);

      // Platform B reads the same user, who has never traded there.
      expect(await reputation.getPlatformReputation(seller.address, otherPlatform.address)).to.equal(0);
      expect(await reputation.getReputation(seller.address)).to.equal(10);
      expect(await reputation.getOutcomeCount(seller.address)).to.equal(1);
    });

    it("adds outcomes from a second reporter that is not the escrow, such as a payments company", async () => {
      const { escrow, reputation, owner, platform, otherPlatform, buyer, seller, stranger } = await loadFixture(deploy);

      // The seller earns 10 through an escrow deal on platform A.
      await escrow.connect(platform).createEscrow(buyer.address, seller.address, AMOUNT, TERMS, 7 * DAY);
      await escrow.connect(buyer).fundEscrow(1, { value: AMOUNT });
      await escrow.connect(buyer).release(1);

      // Platform B reports from its own system, with no escrow involved.
      const payments = stranger;
      await reputation.connect(owner).setReporter(payments.address, true);
      await reputation.connect(payments).recordOutcome(seller.address, otherPlatform.address, 5, ethers.id("invoice-paid-on-time"));

      // One portable score carries both, and each platform's share stays visible.
      expect(await reputation.getReputation(seller.address)).to.equal(15);
      expect(await reputation.getOutcomeCount(seller.address)).to.equal(2);
      expect(await reputation.getPlatformReputation(seller.address, platform.address)).to.equal(10);
      expect(await reputation.getPlatformReputation(seller.address, otherPlatform.address)).to.equal(5);
    });

    it("refuses outcomes from a reporter the owner has not allowed", async () => {
      const { reputation, otherPlatform, seller, stranger } = await loadFixture(deploy);
      await expect(reputation.connect(stranger).recordOutcome(seller.address, otherPlatform.address, 50, ethers.id("fake")))
        .to.be.revertedWithCustomError(reputation, "NotReporter");
    });
  });
});
