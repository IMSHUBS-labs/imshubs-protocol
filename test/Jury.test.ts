import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-toolbox/network-helpers";

import jury from "../deployments/jury.json";
import { deployJury, deployProtocol, practiceKleros } from "../scripts/lib/protocol";
import { AMOUNT, DELIVERY, DELIVERY_WINDOW, HOUR, RELEASE_WINDOW, RESPONSE_WINDOW, State, TERMS } from "./helpers/setup";

// The connector between Escrow and a Kleros jury, tried on a practice court where we give the
// rulings. kleros-check/ runs the same connector against Kleros's own contracts.
const FEE = ethers.parseEther("0.00003");
const Ruling = { None: 0, RefundBuyer: 1, PaySeller: 2 };

async function deploy() {
  const [owner, platform, buyer, seller, stranger, otherPlatform, person] = await ethers.getSigners();
  const { reputation, escrow } = await deployProtocol(owner.address, jury.resolutionWindowSeconds);
  const court = await ethers.deployContract("PracticeCourt", [FEE]);
  const arbiter = await deployJury(escrow, await practiceKleros(court));
  await reputation.approvePlatform(platform.address, "Jury platform", await arbiter.getAddress());
  await reputation.approvePlatform(otherPlatform.address, "Other platform", person.address);

  const upToDispute = async (by = platform, amount = AMOUNT) => {
    await escrow.connect(by).createEscrow(buyer.address, seller.address, amount, TERMS, DELIVERY_WINDOW, RELEASE_WINDOW);
    const id = (await escrow.nextEscrowId()) - 1n;
    await escrow.connect(seller).acceptDeal(id);
    await escrow.connect(buyer).fundEscrow(id, { value: amount });
    await escrow.connect(seller).markDelivered(id, DELIVERY);
    await escrow.connect(buyer).raiseDispute(id, "The logo is red, not blue");
    return id;
  };
  return { owner, platform, buyer, seller, stranger, otherPlatform, person, reputation, escrow, court, arbiter, upToDispute };
}
async function answered() {
  const base = await deploy();
  const id = await base.upToDispute();
  await base.escrow.connect(base.seller).answerDispute(id, "The brief said red");
  return { ...base, id };
}
async function opened() {
  const base = await answered();
  await base.arbiter.connect(base.buyer).openCase(base.id, "", { value: FEE });
  const finish = async (ruling: number) => { await base.court.vote(0, ruling); await base.court.closeAppeals(0); return base.court.connect(base.stranger).executeRuling(0); };
  return { ...base, finish };
}

describe("Jury", () => {
  describe("sending a case", () => {
    it("asks the jury the question both sides were promised", async () => {
      const { court, arbiter } = await loadFixture(deploy);
      const shown = JSON.parse(await court.templates(await arbiter.templateId()));
      expect(shown.question).to.equal(jury.template.question);
      expect(shown.answers.map((a: any) => BigInt(a.id))).to.deep.equal([await arbiter.REFUND_BUYER(), await arbiter.PAY_SELLER()]);
    });

    it("carries out a ruling only once it is final, and only once", async () => {
      const { arbiter, court, buyer, seller, escrow, id, stranger } = await loadFixture(opened);
      const carryOut = () => arbiter.connect(stranger).carryOutRuling(id);
      await expect(carryOut()).to.be.revertedWithCustomError(court, "NotExecutionPeriod");
      await expect(arbiter.carryOutRuling(id + 1n)).to.be.revertedWithCustomError(arbiter, "UnknownCase");
      await court.vote(0, Ruling.PaySeller);
      await court.closeAppeals(0);
      await expect(carryOut()).to.changeEtherBalances([buyer, seller], [0n, AMOUNT]);
      expect((await escrow.getDeal(id)).state).to.equal(State.Resolved);
      await expect(carryOut()).to.be.revertedWithCustomError(arbiter, "AlreadyRuled");
    });

    it("sends the evidence in the same transaction, and nothing if the case cannot open", async () => {
      const { arbiter, court, buyer, seller, id } = await loadFixture(answered);
      await expect(arbiter.connect(buyer).openCase(id, "the terms", { value: 0 })).to.be.revertedWithCustomError(arbiter, "FeeTooLow");
      expect(await court.queryFilter(court.filters.Evidence())).to.have.length(0);
      const tx = await arbiter.connect(seller).openCase(id, "the terms", { value: FEE });
      await expect(tx).to.emit(court, "Evidence").withArgs(0, await arbiter.getAddress(), "the terms");
      await expect(tx).to.emit(arbiter, "CaseOpened").withArgs(id, 0, seller.address, FEE);
    });

    it("opens without evidence too, and then sends none", async () => {
      const { arbiter, court, buyer, id } = await loadFixture(answered);
      await expect(arbiter.connect(buyer).openCase(id, "", { value: FEE })).to.emit(arbiter, "CaseOpened").and.to.not.emit(court, "Evidence");
    });

    it("either side can pay the fee and open it, and gets the change back", async () => {
      const { arbiter, court, buyer, seller, id, upToDispute, escrow } = await loadFixture(answered);
      await expect(arbiter.connect(buyer).openCase(id, "", { value: FEE * 5n })).to.changeEtherBalances([buyer, court, arbiter], [-FEE, FEE, 0n]);
      const second = await upToDispute();
      await escrow.connect(seller).answerDispute(second, "");
      await expect(arbiter.connect(seller).openCase(second, "", { value: FEE })).to.emit(arbiter, "CaseOpened").withArgs(second, 1, seller.address, FEE)
        .and.to.emit(arbiter, "DisputeRequest").withArgs(await court.getAddress(), 1, await arbiter.templateId());
      expect(await arbiter.escrowOf(1)).to.equal(second);
    });

    it("waits for the seller's answer, or for their time to answer to end", async () => {
      const { arbiter, buyer, upToDispute } = await loadFixture(deploy);
      const id = await upToDispute();
      await expect(arbiter.connect(buyer).openCase(id, "", { value: FEE })).to.be.revertedWithCustomError(arbiter, "AwaitingAnswer");
      await time.increase(RESPONSE_WINDOW + 1);
      await expect(arbiter.connect(buyer).openCase(id, "", { value: FEE })).to.emit(arbiter, "CaseOpened");
    });

    it("refuses strangers, low fees, second cases, other arbiters' deals and late cases", async () => {
      const { arbiter, escrow, court, buyer, seller, stranger, otherPlatform, upToDispute, id } = await loadFixture(answered);
      const open = (by: any, deal: bigint, value = FEE) => expect(arbiter.connect(by).openCase(deal, "", { value })).to.be;
      await open(stranger, id).revertedWithCustomError(arbiter, "NotParty");
      await open(buyer, id, FEE - 1n).revertedWithCustomError(arbiter, "FeeTooLow").withArgs(FEE);
      const other = await upToDispute(otherPlatform);
      await escrow.connect(seller).answerDispute(other, "");
      await open(buyer, other).revertedWithCustomError(arbiter, "NotThisArbiter");
      await open(buyer, 99n).revertedWithCustomError(escrow, "UnknownEscrow");
      await arbiter.connect(buyer).openCase(id, "", { value: FEE });
      await open(seller, id).revertedWithCustomError(arbiter, "CaseAlreadyOpen");

      const late = await upToDispute();
      await time.increase(RESPONSE_WINDOW + jury.resolutionWindowSeconds + 1);
      await open(buyer, late).revertedWithCustomError(arbiter, "ArbiterTimeOver");
      await escrow.connect(buyer).claimExpiredDispute(late);
      await open(buyer, late).revertedWithCustomError(arbiter, "NotDisputed");
      expect(await ethers.provider.getBalance(court)).to.equal(FEE);
    });
  });

  describe("the ruling", () => {
    it("refunds the buyer and records who won and lost", async () => {
      const { finish, escrow, arbiter, reputation, buyer, seller, id } = await loadFixture(opened);
      await expect(finish(Ruling.RefundBuyer)).to.changeEtherBalances([buyer, seller, escrow], [AMOUNT, 0n, -AMOUNT]);
      expect((await escrow.getDeal(id)).state).to.equal(State.Resolved);
      expect((await reputation.getRecord(buyer.address)).disputesWon).to.equal(1);
      expect((await reputation.getRecord(seller.address)).disputesLost).to.equal(1);
      const result = await arbiter.getCase(id);
      expect([result.ruled, result.ruling, result.openedBy]).to.deep.equal([true, 1n, buyer.address]);
    });

    it("pays the seller", async () => {
      const { finish, buyer, seller } = await loadFixture(opened);
      await expect(finish(Ruling.PaySeller)).to.changeEtherBalances([buyer, seller], [0n, AMOUNT]);
    });

    it("an appeal can change the result before it is final", async () => {
      const { court, finish, seller, stranger, escrow, id } = await loadFixture(opened);
      await court.vote(0, Ruling.RefundBuyer);
      await expect(court.connect(stranger).executeRuling(0)).to.be.revertedWithCustomError(court, "NotExecutionPeriod");
      expect((await escrow.getDeal(id)).state).to.equal(State.Disputed);
      await expect(finish(Ruling.PaySeller)).to.changeEtherBalance(seller, AMOUNT);
    });

    it("if the jury does not decide, the money is split evenly and nobody's record changes", async () => {
      const { finish, escrow, arbiter, reputation, buyer, seller, id } = await loadFixture(opened);
      await expect(finish(Ruling.None)).to.emit(arbiter, "CaseRuled").withArgs(id, 0, 0, false);
      expect((await escrow.getDeal(id)).state).to.equal(State.Disputed);
      await expect(escrow.connect(seller).claimExpiredDispute(id)).to.be.revertedWithCustomError(escrow, "DeadlineNotReached");
      await time.increaseTo((await escrow.getDeal(id)).deadline + 1n);
      await expect(escrow.connect(seller).claimExpiredDispute(id)).to.changeEtherBalances([buyer, seller], [AMOUNT / 2n, AMOUNT / 2n]);
      expect(await reputation.getOutcomeCount(seller.address)).to.equal(0);
    });

    it("does nothing if the two sides settled while the jury was working", async () => {
      const { finish, escrow, arbiter, seller, buyer, id } = await loadFixture(opened);
      await escrow.connect(seller).refund(id);
      const tx = finish(Ruling.PaySeller);
      await expect(tx).to.emit(arbiter, "CaseRuled").withArgs(id, 0, 2, false);
      await expect(tx).to.changeEtherBalances([buyer, seller], [0n, 0n]);
      expect((await escrow.getDeal(id)).state).to.equal(State.Refunded);
    });

    it("still applies a late ruling if nobody has split the money yet", async () => {
      const { finish, escrow, seller, id } = await loadFixture(opened);
      await time.increaseTo((await escrow.getDeal(id)).deadline + BigInt(HOUR));
      await expect(finish(Ruling.PaySeller)).to.changeEtherBalance(seller, AMOUNT);
    });
  });

  describe("attacks", () => {
    it("only the court can rule, only once, and only with a known answer", async () => {
      const { arbiter, court, escrow, buyer, owner, id, finish } = await loadFixture(opened);
      for (const who of [buyer, owner]) await expect(arbiter.connect(who).rule(0, 1)).to.be.revertedWithCustomError(arbiter, "NotCourt");
      await expect(escrow.connect(owner).resolveDispute(id, buyer.address)).to.be.revertedWithCustomError(escrow, "NotArbiter");
      const asCourt = await ethers.getImpersonatedSigner(await court.getAddress());
      await ethers.provider.send("hardhat_setBalance", [asCourt.address, "0xde0b6b3a7640000"]);
      await expect(arbiter.connect(asCourt).rule(0, 3)).to.be.revertedWithCustomError(arbiter, "InvalidRuling");
      await expect(arbiter.connect(asCourt).rule(7, 1)).to.be.revertedWithCustomError(arbiter, "UnknownCase");
      await finish(Ruling.RefundBuyer);
      await expect(arbiter.connect(asCourt).rule(0, 2)).to.be.revertedWithCustomError(arbiter, "AlreadyRuled");
    });

    it("a loser cannot burn the ruling, or skip the record, by running it with too little gas", async () => {
      const { court, escrow, reputation, seller, buyer, id } = await loadFixture(opened);
      await court.vote(0, Ruling.RefundBuyer); await court.closeAppeals(0);
      const before = await ethers.provider.send("evm_snapshot", []);
      let snapshot = before, burned = 0, settled = 0;
      for (let gas = 40_000; gas <= 460_000; gas += 4_000) {
        await court.connect(seller).executeRuling(0, { gasLimit: gas }).then((t: any) => t.wait()).catch(() => null);
        if ((await escrow.getDeal(id)).state === BigInt(State.Resolved)) {
          settled++;
          expect((await reputation.getRecord(seller.address)).disputesLost, `gas ${gas}`).to.equal(1);
        } else {
          burned++;
          await court.executeRuling(0); // a normal call still goes through afterwards
          expect((await escrow.getDeal(id)).state, `gas ${gas}`).to.equal(State.Resolved);
          expect((await reputation.getRecord(buyer.address)).disputesWon).to.equal(1);
        }
        await ethers.provider.send("evm_revert", [snapshot]);
        snapshot = await ethers.provider.send("evm_snapshot", []);
      }
      expect(burned).to.be.greaterThan(0);
      expect(settled).to.be.greaterThan(0);
    });

    it("never keeps money", async () => {
      const { arbiter, finish, buyer } = await loadFixture(opened);
      await finish(Ruling.RefundBuyer);
      expect(await ethers.provider.getBalance(arbiter)).to.equal(0);
      await expect(buyer.sendTransaction({ to: await arbiter.getAddress(), value: 1n })).to.be.reverted;
    });
  });
});
