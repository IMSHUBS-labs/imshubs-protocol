import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import {
  AMOUNT, DAY, DELIVERY, DELIVERY_WINDOW, HOUR, MIN_AMOUNT, RELEASE_WINDOW, RESOLUTION_WINDOW, RESPONSE_WINDOW,
  Outcome, State, TERMS, accepted, answered, delivered, deploy, disputed, funded, opened,
} from "./helpers/setup";

const balance = (who: { address: string } | string) => ethers.provider.getBalance(typeof who === "string" ? who : who.address);
const stateOf = async (escrow: any, id: bigint) => Number((await escrow.getDeal(id)).state);

describe("Escrow", () => {
  describe("setup", () => {
    it("validates constructor arguments", async () => {
      const { reputation } = await loadFixture(deploy);
      const registry = await reputation.getAddress();
      const factory = await ethers.getContractFactory("Escrow");
      await expect(factory.deploy(ethers.ZeroAddress, MIN_AMOUNT, DAY, DAY)).to.be.revertedWithCustomError(factory, "InvalidParties");
      await expect(factory.deploy(registry, 0, DAY, DAY)).to.be.revertedWithCustomError(factory, "InvalidAmount");
      await expect(factory.deploy(registry, MIN_AMOUNT, 60, DAY)).to.be.revertedWithCustomError(factory, "InvalidWindow");
      await expect(factory.deploy(registry, MIN_AMOUNT, DAY, 91 * DAY)).to.be.revertedWithCustomError(factory, "InvalidWindow");
    });
  });

  describe("opening", () => {
    it("lets an approved platform open a deal with its named arbiter", async () => {
      const { escrow, platform, arbiter, buyer, seller } = await loadFixture(deploy);
      await expect(escrow.connect(platform).createEscrow(buyer.address, seller.address, AMOUNT, TERMS, DELIVERY_WINDOW, RELEASE_WINDOW))
        .to.emit(escrow, "EscrowCreated")
        .withArgs(1n, buyer.address, seller.address, platform.address, arbiter.address, AMOUNT, TERMS);

      const deal = await escrow.getDeal(1);
      expect(deal.arbiter).to.equal(arbiter.address);
      expect(deal.termsHash).to.equal(TERMS);
      expect(deal.state).to.equal(State.Created);
    });

    it("rejects callers that are not approved platforms", async () => {
      const { escrow, stranger, buyer, seller } = await loadFixture(deploy);
      await expect(
        escrow.connect(stranger).createEscrow(buyer.address, seller.address, AMOUNT, TERMS, DELIVERY_WINDOW, RELEASE_WINDOW)
      ).to.be.revertedWithCustomError(escrow, "NotApprovedPlatform");
    });

    it("needs a named arbiter", async () => {
      const { escrow, reputation, stranger, buyer, seller } = await loadFixture(deploy);
      await reputation.approvePlatform(stranger.address, "Reads and reports only", ethers.ZeroAddress);
      await expect(
        escrow.connect(stranger).createEscrow(buyer.address, seller.address, AMOUNT, TERMS, DELIVERY_WINDOW, RELEASE_WINDOW)
      ).to.be.revertedWithCustomError(escrow, "NoArbiter");
    });

    it("rejects invalid parties", async () => {
      const { escrow, platform, arbiter, buyer, seller } = await loadFixture(deploy);
      const zero = ethers.ZeroAddress;
      const pairs = [
        [buyer.address, buyer.address], [zero, seller.address], [buyer.address, zero],
        [platform.address, seller.address], [buyer.address, platform.address],
        [arbiter.address, seller.address], [buyer.address, arbiter.address],
      ];
      for (const [b, s] of pairs) {
        await expect(escrow.connect(platform).createEscrow(b, s, AMOUNT, TERMS, DELIVERY_WINDOW, RELEASE_WINDOW))
          .to.be.revertedWithCustomError(escrow, "InvalidParties");
      }
    });

    it("rejects amounts below the minimum and windows outside the limits", async () => {
      const { escrow, platform, buyer, seller } = await loadFixture(deploy);
      const create = (amount: bigint, delivery: number, release: number) =>
        escrow.connect(platform).createEscrow(buyer.address, seller.address, amount, TERMS, delivery, release);
      await expect(create(MIN_AMOUNT - 1n, DAY, DAY)).to.be.revertedWithCustomError(escrow, "InvalidAmount");
      await expect(create(AMOUNT, HOUR - 1, DAY)).to.be.revertedWithCustomError(escrow, "InvalidWindow");
      await expect(create(AMOUNT, DAY, HOUR - 1)).to.be.revertedWithCustomError(escrow, "InvalidWindow");
      await expect(create(AMOUNT, 90 * DAY + 1, DAY)).to.be.revertedWithCustomError(escrow, "InvalidWindow");
      await expect(create(AMOUNT, DAY, 90 * DAY + 1)).to.be.revertedWithCustomError(escrow, "InvalidWindow");
      await expect(create(MIN_AMOUNT, HOUR, 90 * DAY)).to.emit(escrow, "EscrowCreated");
    });

    it("reverts for unknown deals", async () => {
      const { escrow } = await loadFixture(deploy);
      await expect(escrow.getDeal(99)).to.be.revertedWithCustomError(escrow, "UnknownEscrow");
    });
  });

  describe("accepting", () => {
    it("only the seller can accept, once", async () => {
      const { escrow, buyer, seller, id } = await loadFixture(opened);
      await expect(escrow.connect(buyer).acceptDeal(id)).to.be.revertedWithCustomError(escrow, "NotSeller");
      await expect(escrow.connect(seller).acceptDeal(id)).to.emit(escrow, "DealAccepted").withArgs(id);
      expect(await stateOf(escrow, id)).to.equal(State.Accepted);
      await expect(escrow.connect(seller).acceptDeal(id)).to.be.revertedWithCustomError(escrow, "WrongState");
    });

    it("cannot accept or fund an expired offer", async () => {
      const o = await loadFixture(opened);
      await time.increase(7 * DAY + 1);
      await expect(o.escrow.connect(o.seller).acceptDeal(o.id)).to.be.revertedWithCustomError(o.escrow, "DeadlinePassed");

      const a = await loadFixture(accepted);
      await time.increase(7 * DAY + 1);
      await expect(a.escrow.connect(a.buyer).fundEscrow(a.id, { value: AMOUNT })).to.be.revertedWithCustomError(a.escrow, "DeadlinePassed");
    });
  });

  describe("funding and cancelling", () => {
    it("takes the exact amount and starts the delivery clock", async () => {
      const { escrow, buyer, id } = await loadFixture(accepted);
      await expect(escrow.connect(buyer).fundEscrow(id, { value: AMOUNT })).to.emit(escrow, "EscrowFunded");
      const deal = await escrow.getDeal(id);
      expect(deal.state).to.equal(State.Funded);
      expect(deal.deadline).to.equal(BigInt(await time.latest()) + BigInt(DELIVERY_WINDOW));
      expect(await balance(await escrow.getAddress())).to.equal(AMOUNT);
    });

    it("rejects the wrong payer, the wrong amount and paying twice", async () => {
      const { escrow, seller, buyer, id } = await loadFixture(accepted);
      await expect(escrow.connect(seller).fundEscrow(id, { value: AMOUNT })).to.be.revertedWithCustomError(escrow, "NotBuyer");
      await expect(escrow.connect(buyer).fundEscrow(id, { value: AMOUNT - 1n })).to.be.revertedWithCustomError(escrow, "WrongFundingAmount");
      await escrow.connect(buyer).fundEscrow(id, { value: AMOUNT });
      await expect(escrow.connect(buyer).fundEscrow(id, { value: AMOUNT })).to.be.revertedWithCustomError(escrow, "WrongState");
    });

    it("lets the buyer, the seller or the platform cancel before funding", async () => {
      for (const who of ["buyer", "seller", "platform"] as const) {
        const f = await loadFixture(opened);
        await expect(f.escrow.connect(f[who]).cancel(f.id)).to.emit(f.escrow, "EscrowCancelled").withArgs(f.id);
        expect(await stateOf(f.escrow, f.id)).to.equal(State.Cancelled);
      }
      const a = await loadFixture(accepted);
      await expect(a.escrow.connect(a.buyer).cancel(a.id)).to.emit(a.escrow, "EscrowCancelled");
    });

    it("lets anyone clear an expired offer, but not before", async () => {
      const { escrow, stranger, id } = await loadFixture(opened);
      await expect(escrow.connect(stranger).cancel(id)).to.be.revertedWithCustomError(escrow, "NotParty");
      await time.increase(7 * DAY + 1);
      await expect(escrow.connect(stranger).cancel(id)).to.emit(escrow, "EscrowCancelled");
    });

    it("cannot cancel after funding", async () => {
      const { escrow, buyer, id } = await loadFixture(funded);
      await expect(escrow.connect(buyer).cancel(id)).to.be.revertedWithCustomError(escrow, "WrongState");
    });
  });

  describe("delivering", () => {
    it("records the delivery hash and starts the checking clock", async () => {
      const { escrow, seller, id } = await loadFixture(funded);
      await expect(escrow.connect(seller).markDelivered(id, DELIVERY)).to.emit(escrow, "DeliveryMarked");
      const deal = await escrow.getDeal(id);
      expect(deal.state).to.equal(State.Delivered);
      expect(deal.deliveryHash).to.equal(DELIVERY);
      expect(deal.deadline).to.equal(BigInt(await time.latest()) + BigInt(RELEASE_WINDOW));
    });

    it("only the seller, with a real hash, on time", async () => {
      const { escrow, buyer, seller, id } = await loadFixture(funded);
      await expect(escrow.connect(buyer).markDelivered(id, DELIVERY)).to.be.revertedWithCustomError(escrow, "NotSeller");
      await expect(escrow.connect(seller).markDelivered(id, ethers.ZeroHash)).to.be.revertedWithCustomError(escrow, "InvalidDelivery");
      await time.increase(DELIVERY_WINDOW + 1);
      await expect(escrow.connect(seller).markDelivered(id, DELIVERY)).to.be.revertedWithCustomError(escrow, "DeadlinePassed");
    });

    it("gives the buyer everything back when delivery is late, and records it against the seller", async () => {
      const { escrow, reputation, buyer, seller, stranger, id } = await loadFixture(funded);
      await expect(escrow.connect(buyer).reclaimUndelivered(id)).to.be.revertedWithCustomError(escrow, "DeadlineNotReached");
      await time.increase(DELIVERY_WINDOW + 1);
      await expect(escrow.connect(stranger).reclaimUndelivered(id)).to.be.revertedWithCustomError(escrow, "NotBuyer");
      await expect(escrow.connect(buyer).reclaimUndelivered(id)).to.changeEtherBalance(buyer, AMOUNT);
      expect(await stateOf(escrow, id)).to.equal(State.Refunded);
      expect((await reputation.getRecord(seller.address)).defaulted).to.equal(1);
      expect(await reputation.getOutcomeCount(buyer.address)).to.equal(0);
    });

    it("cannot reclaim once delivery is marked", async () => {
      const { escrow, buyer, id } = await loadFixture(delivered);
      await time.increase(DELIVERY_WINDOW + 1);
      await expect(escrow.connect(buyer).reclaimUndelivered(id)).to.be.revertedWithCustomError(escrow, "WrongState");
    });
  });

  describe("releasing and refunding", () => {
    it("pays the seller and records the deal for both sides", async () => {
      const { escrow, reputation, buyer, seller, id } = await loadFixture(delivered);
      await expect(escrow.connect(buyer).release(id)).to.changeEtherBalance(seller, AMOUNT);
      expect(await stateOf(escrow, id)).to.equal(State.Completed);
      for (const who of [buyer, seller]) {
        expect(await reputation.getReputation(who.address)).to.equal(10);
        const r = await reputation.getRecord(who.address);
        expect([r.completed, r.counterparties, r.value]).to.deep.equal([1n, 1n, AMOUNT]);
      }
    });

    it("works at every stage where the contract holds the money, for the buyer only", async () => {
      for (const stage of [funded, delivered, disputed]) {
        const f = await loadFixture(stage);
        await expect(f.escrow.connect(f.seller).release(f.id)).to.be.revertedWithCustomError(f.escrow, "NotBuyer");
        await expect(f.escrow.connect(f.buyer).release(f.id)).to.changeEtherBalance(f.seller, AMOUNT);
        await expect(f.escrow.connect(f.buyer).release(f.id)).to.be.revertedWithCustomError(f.escrow, "WrongState");
      }
      const o = await loadFixture(accepted);
      await expect(o.escrow.connect(o.buyer).release(o.id)).to.be.revertedWithCustomError(o.escrow, "WrongState");
    });

    it("lets the seller refund at every one of those stages, with no reputation change", async () => {
      for (const stage of [funded, delivered, disputed]) {
        const f = await loadFixture(stage);
        await expect(f.escrow.connect(f.buyer).refund(f.id)).to.be.revertedWithCustomError(f.escrow, "NotSeller");
        await expect(f.escrow.connect(f.seller).refund(f.id)).to.changeEtherBalance(f.buyer, AMOUNT);
        expect(await stateOf(f.escrow, f.id)).to.equal(State.Refunded);
        expect(await f.reputation.getOutcomeCount(f.seller.address)).to.equal(0);
        await expect(f.escrow.connect(f.seller).refund(f.id)).to.be.revertedWithCustomError(f.escrow, "WrongState");
      }
    });

    it("still settles if the platform was removed mid-deal, and logs the skipped record", async () => {
      const { escrow, reputation, buyer, seller, platform, id } = await loadFixture(delivered);
      await reputation.removePlatform(platform.address);
      const tx = escrow.connect(buyer).release(id);
      await expect(tx).to.changeEtherBalance(seller, AMOUNT);
      await expect(tx).to.emit(escrow, "ReputationSkipped").withArgs(id, seller.address);
      expect(await reputation.getReputation(seller.address)).to.equal(0);
    });

    it("lets the seller collect once the buyer has gone quiet, not before", async () => {
      const { escrow, reputation, seller, buyer, id } = await loadFixture(delivered);
      await expect(escrow.connect(seller).claimAfterDeadline(id)).to.be.revertedWithCustomError(escrow, "DeadlineNotReached");
      await time.increase(RELEASE_WINDOW + 1);
      await expect(escrow.connect(buyer).claimAfterDeadline(id)).to.be.revertedWithCustomError(escrow, "NotSeller");
      await expect(escrow.connect(seller).claimAfterDeadline(id)).to.changeEtherBalance(seller, AMOUNT);
      expect(await reputation.getReputation(seller.address)).to.equal(10);
    });

    it("never lets the seller collect without marking delivery", async () => {
      const { escrow, seller, id } = await loadFixture(funded);
      await time.increase(60 * DAY);
      await expect(escrow.connect(seller).claimAfterDeadline(id)).to.be.revertedWithCustomError(escrow, "WrongState");
    });
  });

  describe("disputes", () => {
    it("lets only the buyer dispute, after delivery and before the deadline", async () => {
      const f = await loadFixture(funded);
      await expect(f.escrow.connect(f.buyer).raiseDispute(f.id, "x")).to.be.revertedWithCustomError(f.escrow, "WrongState");

      const { escrow, arbiter, buyer, seller, id } = await loadFixture(delivered);
      await expect(escrow.connect(seller).raiseDispute(id, "x")).to.be.revertedWithCustomError(escrow, "NotBuyer");
      await expect(escrow.connect(buyer).raiseDispute(id, "late")).to.emit(escrow, "DisputeRaised").withArgs(id, arbiter.address, "late");

      const late = await loadFixture(delivered);
      await time.increase(RELEASE_WINDOW + 1);
      await expect(late.escrow.connect(late.buyer).raiseDispute(late.id, "x")).to.be.revertedWithCustomError(late.escrow, "DeadlinePassed");
    });

    it("lets the seller answer once", async () => {
      const { escrow, buyer, seller, id } = await loadFixture(disputed);
      await expect(escrow.connect(buyer).answerDispute(id, "x")).to.be.revertedWithCustomError(escrow, "NotSeller");
      await expect(escrow.connect(seller).answerDispute(id, "sent on Monday")).to.emit(escrow, "DisputeAnswered").withArgs(id, "sent on Monday");
      await expect(escrow.connect(seller).answerDispute(id, "again")).to.be.revertedWithCustomError(escrow, "AlreadyAnswered");
    });

    it("limits the length of reasons and answers", async () => {
      const long = "a".repeat(1001);
      const d = await loadFixture(delivered);
      await expect(d.escrow.connect(d.buyer).raiseDispute(d.id, long)).to.be.revertedWithCustomError(d.escrow, "StatementTooLong");
      const f = await loadFixture(disputed);
      await expect(f.escrow.connect(f.seller).answerDispute(f.id, long)).to.be.revertedWithCustomError(f.escrow, "StatementTooLong");
    });

    it("makes the arbiter wait for the seller's side or for the response time to end", async () => {
      const { escrow, arbiter, buyer, id } = await loadFixture(disputed);
      await expect(escrow.connect(arbiter).resolveDispute(id, buyer.address)).to.be.revertedWithCustomError(escrow, "AwaitingResponse");
      await time.increase(RESPONSE_WINDOW + 1);
      await expect(escrow.connect(arbiter).resolveDispute(id, buyer.address)).to.changeEtherBalance(buyer, AMOUNT);
    });

    it("rules for the buyer: refund, and both records updated", async () => {
      const { escrow, reputation, arbiter, buyer, seller, id } = await loadFixture(answered);
      await expect(escrow.connect(arbiter).resolveDispute(id, buyer.address)).to.changeEtherBalance(buyer, AMOUNT);
      expect(await stateOf(escrow, id)).to.equal(State.Resolved);
      expect((await reputation.getRecord(buyer.address)).disputesWon).to.equal(1);
      expect((await reputation.getRecord(seller.address)).disputesLost).to.equal(1);
      expect(await reputation.getReputation(buyer.address)).to.equal(5);
    });

    it("rules for the seller", async () => {
      const { escrow, reputation, arbiter, buyer, seller, id } = await loadFixture(answered);
      await expect(escrow.connect(arbiter).resolveDispute(id, seller.address)).to.changeEtherBalance(seller, AMOUNT);
      expect((await reputation.getRecord(buyer.address)).disputesLost).to.equal(1);
    });

    it("takes a ruling only from the deal's arbiter, and only for a party", async () => {
      const { escrow, platform, otherArbiter, arbiter, stranger, buyer, id } = await loadFixture(answered);
      for (const who of [platform, otherArbiter, buyer, stranger]) {
        await expect(escrow.connect(who).resolveDispute(id, buyer.address)).to.be.revertedWithCustomError(escrow, "NotArbiter");
      }
      await expect(escrow.connect(arbiter).resolveDispute(id, stranger.address)).to.be.revertedWithCustomError(escrow, "InvalidWinner");
    });

    it("cannot rule on a deal that is not disputed", async () => {
      const { escrow, arbiter, buyer, id } = await loadFixture(delivered);
      await expect(escrow.connect(arbiter).resolveDispute(id, buyer.address)).to.be.revertedWithCustomError(escrow, "WrongState");
    });

    it("splits evenly if the arbiter never rules, with no reputation change", async () => {
      const { escrow, reputation, buyer, seller, stranger, id } = await loadFixture(disputed);
      await time.increase(RESPONSE_WINDOW + RESOLUTION_WINDOW - HOUR);
      await expect(escrow.connect(buyer).claimExpiredDispute(id)).to.be.revertedWithCustomError(escrow, "DeadlineNotReached");
      await time.increase(2 * HOUR);
      await expect(escrow.connect(stranger).claimExpiredDispute(id)).to.be.revertedWithCustomError(escrow, "NotParty");
      await expect(escrow.connect(seller).claimExpiredDispute(id)).to.changeEtherBalances([buyer, seller], [AMOUNT / 2n, AMOUNT / 2n]);
      expect(await reputation.getOutcomeCount(seller.address)).to.equal(0);
    });

    it("gives the odd unit to the buyer", async () => {
      const { escrow, buyer, seller, open } = await loadFixture(deploy);
      const odd = MIN_AMOUNT + 1n;
      const id = await open(buyer, seller, odd);
      await escrow.connect(seller).acceptDeal(id);
      await escrow.connect(buyer).fundEscrow(id, { value: odd });
      await escrow.connect(seller).markDelivered(id, DELIVERY);
      await escrow.connect(buyer).raiseDispute(id, "x");
      await time.increase(RESPONSE_WINDOW + RESOLUTION_WINDOW + 1);
      await expect(escrow.connect(seller).claimExpiredDispute(id)).to.changeEtherBalances([buyer, seller], [odd / 2n + 1n, odd / 2n]);
    });
  });

  describe("hostile recipients", () => {
    // A buyer contract that refuses ETH, refunded by the seller.
    async function blocked() {
      const base = await deploy();
      const rejecter = await ethers.deployContract("RejectingReceiver");
      const address = await rejecter.getAddress();
      const id = await base.open({ address }, base.seller);
      await base.escrow.connect(base.seller).acceptDeal(id);
      const target = await base.escrow.getAddress();
      await rejecter.call(target, base.escrow.interface.encodeFunctionData("fundEscrow", [id]), { value: AMOUNT });
      return { ...base, rejecter, address, target, id };
    }

    it("keeps the money for later instead of blocking the deal", async () => {
      const { escrow, seller, rejecter, address, target, id } = await loadFixture(blocked);
      await expect(escrow.connect(seller).refund(id)).to.emit(escrow, "PayoutDeferred").withArgs(address, AMOUNT);
      expect(await escrow.pendingWithdrawals(address)).to.equal(AMOUNT);

      const withdraw = escrow.interface.encodeFunctionData("withdraw");
      await expect(rejecter.call(target, withdraw)).to.be.revertedWith("call failed");
      expect(await escrow.pendingWithdrawals(address)).to.equal(AMOUNT);

      await rejecter.setAccepting(true);
      await rejecter.call(target, withdraw);
      expect(await escrow.pendingWithdrawals(address)).to.equal(0);
      expect(await balance(address)).to.equal(AMOUNT);
    });

    it("has nothing to withdraw by default", async () => {
      const { escrow, stranger } = await loadFixture(deploy);
      await expect(escrow.connect(stranger).withdraw()).to.be.revertedWithCustomError(escrow, "NothingToWithdraw");
    });
  });

  describe("portable reputation end to end", () => {
    it("carries a record from one platform to another, and adds a second reporter's outcomes", async () => {
      const { escrow, reputation, platform, otherPlatform, buyer, seller, reporter, id } = await loadFixture(delivered);
      await escrow.connect(buyer).release(id);
      expect(await reputation.getPlatformReputation(seller.address, otherPlatform.address)).to.equal(0);
      expect(await reputation.getReputation(seller.address)).to.equal(10);

      // Platform B reports from its own system, with no escrow involved.
      await reputation.setPlatformReporter(reporter.address, otherPlatform.address);
      await reputation.connect(reporter)
        .recordOutcome(seller.address, ethers.ZeroAddress, otherPlatform.address, Outcome.Completed, 0, ethers.id("invoice-paid"));
      expect(await reputation.getReputation(seller.address)).to.equal(20);
      expect(await reputation.getPlatformReputation(seller.address, platform.address)).to.equal(10);
      expect(await reputation.getPlatformReputation(seller.address, otherPlatform.address)).to.equal(10);
    });
  });
});
