import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import jury from "../../deployments/jury.json";
import parameters from "../../deployments/parameters.json";
import { caseEvidence } from "../../app/jury.js";

// Runs the Imshubs connector against Kleros's own contracts (KlerosCore, SortitionModule,
// DisputeKitClassic). The courts copy Kleros's settings file for its test network, including the
// Agentic Commerce Court (8) inside the Commerce Court (7), whose jurors are expected to be AI agents.
const MINUTE = 60, HOUR = 3600, DAY = 24 * HOUR;
const FEE_PER_JUROR = ethers.parseEther("0.00027"), MIN_STAKE = ethers.parseEther("11000"), AMOUNT = ethers.parseEther("1");
const TIMES = { evidence: 15 * MINUTE, commit: 45 * MINUTE, vote: 30 * MINUTE, appeal: 36 * HOUR };
const VOTES = { None: 0n, RefundBuyer: 1n, PaySeller: 2n };
const Period = { evidence: 0n, commit: 1n, vote: 2n, appeal: 3n, execution: 4n };

async function proxied(name: string, args: unknown[]) {
  const logic = await ethers.deployContract(name);
  const proxy = await ethers.deployContract("UUPSProxy", [await logic.getAddress(), logic.interface.encodeFunctionData("initialize", args)]);
  return ethers.getContractAt(name, await proxy.getAddress());
}

async function setup(seats = jury.jurors) {
  const [owner, platform, buyer, seller, stranger, ...rest] = await ethers.getSigners();
  const jurors = rest.slice(0, 5);
  // ---- Kleros
  const pnk = await ethers.deployContract("PinakionV2");
  const templates = await proxied("DisputeTemplateRegistry", [owner.address]);
  const evidence = await proxied("EvidenceModule", [owner.address]);
  const rng = await ethers.deployContract("IncrementalNG", [7]);
  const kit = await proxied("DisputeKitClassic", [owner.address, ethers.ZeroAddress, ethers.ZeroAddress]);
  const nonce = await owner.getNonce();
  const coreAddress = ethers.getCreateAddress({ from: owner.address, nonce: nonce + 3 }); // logic, proxy, logic, proxy
  const sortition = await proxied("SortitionModule", [owner.address, coreAddress, 30 * 60, 30 * 60, await rng.getAddress(), ethers.MaxUint256, ethers.MaxUint256]);
  const core = await proxied("KlerosCore", [owner.address, owner.address, await pnk.getAddress(), ethers.ZeroAddress, await kit.getAddress(), true,
    [ethers.parseEther("150"), 5000, 10n ** 13n, 511], [12 * HOUR, 12 * HOUR, 12 * HOUR, 12 * HOUR], ethers.toBeHex(5), await sortition.getAddress(), ethers.ZeroAddress, ethers.ZeroAddress, ethers.ZeroAddress]);
  expect(await core.getAddress()).to.equal(coreAddress);
  await kit.changeCore(coreAddress);
  const court = (parent: number, fee: bigint, jump: number, times: number[]) => core.createCourt(parent, true, MIN_STAKE, 170, fee, jump, times, ethers.toBeHex(5), [1], ethers.ZeroAddress);
  for (let id = 2; id <= 7; id++) await court(1, ethers.parseEther("0.018"), 31, [78 * HOUR, 162 * HOUR, 162 * HOUR, 108 * HOUR]); // 7 is the Commerce Court
  await court(7, FEE_PER_JUROR, 7, Object.values(TIMES));
  for (const j of jurors) {
    await pnk.transfer(j.address, ethers.parseEther("50000"));
    await pnk.connect(j).approve(coreAddress, ethers.MaxUint256);
    await core.connect(j).setStake(jury.courtId, ethers.parseEther("40000"));
  }
  // ---- Imshubs
  const reputation = await ethers.deployContract("Reputation", [owner.address]);
  const escrow = await ethers.deployContract("Escrow", [await reputation.getAddress(), ethers.parseEther(parameters.minAmountEth), parameters.responseWindowSeconds, jury.resolutionWindowSeconds]);
  await reputation.setProtocolReporter(await escrow.getAddress(), true);
  const settings = ethers.AbiCoder.defaultAbiCoder().encode(["uint256", "uint256", "uint256"], [jury.courtId, seats, jury.disputeKit]);
  const arbiter = await ethers.deployContract("KlerosArbiter", [await escrow.getAddress(), coreAddress, settings, await evidence.getAddress(), await templates.getAddress(), JSON.stringify(jury.template)]);
  await reputation.approvePlatform(platform.address, "Jury platform", await arbiter.getAddress());

  await escrow.connect(platform).createEscrow(buyer.address, seller.address, AMOUNT, ethers.id("terms"), 5 * DAY, 7 * DAY);
  await escrow.connect(seller).acceptDeal(1);
  await escrow.connect(buyer).fundEscrow(1, { value: AMOUNT });
  await escrow.connect(seller).markDelivered(1, ethers.id("delivery"));
  await escrow.connect(buyer).raiseDispute(1, "The logo is red, not blue");
  await escrow.connect(seller).answerDispute(1, "The brief said red");
  const all = { owner, platform, buyer, seller, stranger, jurors, core, kit, sortition, evidence, templates, reputation, escrow, arbiter, pnk };
  return all;
}
type Setup = Awaited<ReturnType<typeof setup>>;

async function draw(s: Setup, round: number) {
  await time.increase(31 * 60);
  if ((await s.sortition.phase()) === 0n) await s.sortition.passPhase(); // staking -> generating
  if ((await s.sortition.phase()) === 1n) await s.sortition.passPhase(); // generating -> drawing
  await s.core.draw(0, 1000);
  const drawn: string[] = [...(await s.core.getRoundInfo(0, round)).drawnJurors];
  await time.increase(31 * 60);
  await s.sortition.passPhase().catch(() => null);
  return drawn;
}
// Every drawn juror first commits a hidden vote, then shows it. `choose` gives the vote for each seat.
async function hearing(s: Setup, round: number, choose: (seat: number) => bigint) {
  const drawn = await draw(s, round);
  const seats = [...new Set(drawn)].map((address) => ({ juror: s.jurors.find((j) => j.address === address)!, ids: drawn.flatMap((a, i) => (a === address ? [i] : [])) }));
  if (round === 0) await time.increase(TIMES.evidence);
  await s.core.passPeriod(0);
  expect((await s.core.disputes(0)).period).to.equal(Period.commit);
  const plan = seats.flatMap(({ juror, ids }) => ids.map((id) => ({ juror, id, vote: choose(id), salt: BigInt(id + 100) })));
  for (const v of plan) await s.kit.connect(v.juror).castCommit(0, [v.id], await s.kit.hashVote(v.vote, v.salt, ""));
  await s.core.passPeriod(0);
  for (const v of plan) await s.kit.connect(v.juror).castVote(0, [v.id], v.vote, v.salt, "Compared the terms with the proof");
  await s.core.passPeriod(0);
  expect((await s.core.disputes(0)).period).to.equal(Period.appeal);
  return drawn.length;
}

describe("Imshubs with the Kleros V2 court contracts", () => {
  it("opens a case with the exact fee, and the court knows who asked", async () => {
    const s = await setup();
    expect(await s.arbiter.courtFee()).to.equal(FEE_PER_JUROR * BigInt(jury.jurors));
    await expect(s.arbiter.connect(s.buyer).openCase(1, "", { value: AMOUNT })).to.changeEtherBalances([s.buyer, s.core], [-FEE_PER_JUROR * 3n, FEE_PER_JUROR * 3n]);
    expect((await s.core.disputes(0)).courtID).to.equal(jury.courtId);
    expect((await s.core.disputes(0)).arbitrated).to.equal(await s.arbiter.getAddress());
    await expect(s.evidence.connect(s.seller).submitEvidence(0, JSON.stringify({ name: "The agreed terms", description: "Red logo, SVG and PNG" }))).to.emit(s.evidence, "Evidence");
  });

  it("if Kleros has not approved the connector, opening a case fails and nobody loses money", async () => {
    const s = await setup();
    await s.core.changeArbitrableWhitelistEnabled(true);
    const fee = await s.arbiter.courtFee();
    await expect(s.arbiter.connect(s.buyer).openCase(1, "", { value: fee })).to.be.revertedWithCustomError(s.core, "ArbitrableNotWhitelisted");
    expect((await s.arbiter.getCase(1)).openedBy).to.equal(ethers.ZeroAddress);
    await s.core.changeArbitrableWhitelist(await s.arbiter.getAddress(), true);
    await expect(s.arbiter.connect(s.buyer).openCase(1, "", { value: fee })).to.emit(s.arbiter, "CaseOpened");
  });

  it("three jurors vote 2 to 1 for the buyer: the buyer is refunded and both records change", async () => {
    const s = await setup();
    await s.arbiter.connect(s.buyer).openCase(1, "", { value: await s.arbiter.courtFee() });
    const from = await time.latest();
    expect(await hearing(s, 0, (seat) => (seat === 0 ? VOTES.PaySeller : VOTES.RefundBuyer))).to.equal(3);
    await expect(s.core.connect(s.seller).executeRuling(0)).to.be.reverted; // appeals are still open
    await time.increase(TIMES.appeal);
    await s.core.passPeriod(0);
    await expect(s.core.connect(s.stranger).executeRuling(0)).to.changeEtherBalances([s.buyer, s.seller], [AMOUNT, 0n]);
    console.log(`      from opening to ruling: ${(((await time.latest()) - from) / HOUR).toFixed(1)} hours of court time (votes cast at once)`);
    expect((await s.reputation.getRecord(s.buyer.address)).disputesWon).to.equal(1);
    expect((await s.reputation.getRecord(s.seller.address)).disputesLost).to.equal(1);
    await s.core.execute(0, 0, 100); // jurors are paid and the minority vote loses part of its stake
  });

  it("the seller appeals and wins in a second round with more jurors", async () => {
    const s = await setup();
    await s.arbiter.connect(s.buyer).openCase(1, "", { value: await s.arbiter.courtFee() });
    const first = await hearing(s, 0, () => VOTES.RefundBuyer);
    const before = await ethers.provider.getBalance(s.seller);
    await s.kit.connect(s.seller).fundAppeal(0, VOTES.PaySeller, { value: AMOUNT });
    await s.kit.connect(s.buyer).fundAppeal(0, VOTES.RefundBuyer, { value: AMOUNT });
    console.log(`      the seller's side of the appeal cost ${ethers.formatEther(before - (await ethers.provider.getBalance(s.seller)))} ETH, network fee included`);
    const second = await hearing(s, 1, () => VOTES.PaySeller);
    console.log(`      jurors: ${first}, then ${second}`);
    expect(second).to.be.greaterThan(first);
    await time.increase(TIMES.appeal);
    await s.core.passPeriod(0);
    await expect(s.core.executeRuling(0)).to.changeEtherBalances([s.buyer, s.seller], [0n, AMOUNT]);
  });

  it("an appeal only one side pays for is won by that side", async () => {
    const s = await setup();
    await s.arbiter.connect(s.buyer).openCase(1, "", { value: await s.arbiter.courtFee() });
    await hearing(s, 0, () => VOTES.RefundBuyer);
    const before = await ethers.provider.getBalance(s.seller);
    await s.kit.connect(s.seller).fundAppeal(0, VOTES.PaySeller, { value: AMOUNT });
    console.log(`      the losing side paid ${ethers.formatEther(before - (await ethers.provider.getBalance(s.seller)))} ETH, network fee included`);
    await time.increase(TIMES.appeal);
    await s.core.passPeriod(0);
    await expect(s.core.executeRuling(0)).to.changeEtherBalances([s.buyer, s.seller], [0n, AMOUNT]);
  });

  it("a second appeal moves to the Commerce Court, which is too slow for the 14 day limit", async () => {
    const s = await setup();
    await s.arbiter.connect(s.buyer).openCase(1, "", { value: await s.arbiter.courtFee() });
    for (const [round, vote] of [[0, VOTES.RefundBuyer], [1, VOTES.PaySeller]] as const) {
      await hearing(s, round, () => vote);
      expect((await s.core.disputes(0)).courtID).to.equal(jury.courtId);
      console.log(`      court fee for appeal ${round + 1}: ${ethers.formatEther(await s.core.appealCost(0))} ETH`);
      await s.kit.connect(s.seller).fundAppeal(0, VOTES.PaySeller, { value: AMOUNT });
      await s.kit.connect(s.buyer).fundAppeal(0, VOTES.RefundBuyer, { value: AMOUNT });
    }
    expect((await s.core.disputes(0)).courtID).to.equal(7);
    expect((162 + 162 + 108) * HOUR).to.be.greaterThan(jury.resolutionWindowSeconds);
  });

  it("sends the terms and statements with the case, inside the evidence period", async () => {
    const s = await setup();
    const deal = { ...(await s.escrow.getDeal(1)).toObject(), id: 1 };
    const text = caseEvidence({ chainId: 31337, escrow: await s.escrow.getAddress(), deal, reason: "The logo is red, not blue", answer: "The brief said red", openedBy: "buyer" });
    const tx = await s.arbiter.connect(s.buyer).openCase(1, text, { value: await s.arbiter.courtFee() });
    await expect(tx).to.emit(s.evidence, "Evidence").withArgs(0, await s.arbiter.getAddress(), text);
    expect((await s.core.disputes(0)).period).to.equal(Period.evidence);
    console.log(`      sending a full case used ${(await tx.wait())!.gasUsed} gas`);
  });

  it("one juror: a third of the fee, the same ruling path, and an appeal brings three", async () => {
    const s = await setup(1);
    expect(await s.arbiter.courtFee()).to.equal(FEE_PER_JUROR);
    await s.arbiter.connect(s.buyer).openCase(1, "", { value: FEE_PER_JUROR });
    expect(await hearing(s, 0, () => VOTES.RefundBuyer)).to.equal(1);
    console.log(`      court fee for its appeal: ${ethers.formatEther(await s.core.appealCost(0))} ETH`);
    await s.kit.connect(s.seller).fundAppeal(0, VOTES.PaySeller, { value: AMOUNT });
    await s.kit.connect(s.buyer).fundAppeal(0, VOTES.RefundBuyer, { value: AMOUNT });
    expect(await hearing(s, 1, (seat) => (seat === 0 ? VOTES.RefundBuyer : VOTES.PaySeller))).to.equal(3);
    await time.increase(TIMES.appeal);
    await s.core.passPeriod(0);
    await expect(s.core.executeRuling(0)).to.changeEtherBalances([s.buyer, s.seller], [0n, AMOUNT]);
  });

  it("one juror who does not vote leaves the money for an even split", async () => {
    const s = await setup(1);
    await s.arbiter.connect(s.buyer).openCase(1, "", { value: FEE_PER_JUROR });
    await draw(s, 0);
    for (const length of Object.values(TIMES)) { await time.increase(length); await s.core.passPeriod(0); }
    await expect(s.core.executeRuling(0)).to.changeEtherBalances([s.buyer, s.seller], [0n, 0n]);
    expect((await s.arbiter.getCase(1)).ruling).to.equal(0);
  });

  it("jurors who refuse to decide leave the money for an even split", async () => {
    const s = await setup();
    await s.arbiter.connect(s.seller).openCase(1, "", { value: await s.arbiter.courtFee() });
    await hearing(s, 0, () => VOTES.None);
    await time.increase(TIMES.appeal);
    await s.core.passPeriod(0);
    await expect(s.core.executeRuling(0)).to.changeEtherBalances([s.buyer, s.seller], [0n, 0n]);
    await time.increaseTo((await s.escrow.getDeal(1)).deadline + 1n);
    await expect(s.escrow.connect(s.buyer).claimExpiredDispute(1)).to.changeEtherBalances([s.buyer, s.seller], [AMOUNT / 2n, AMOUNT / 2n]);
  });

  it("nobody votes: the slowest case still ends before the 14 day limit", async () => {
    const s = await setup();
    await s.arbiter.connect(s.buyer).openCase(1, "", { value: await s.arbiter.courtFee() });
    const from = await time.latest();
    await draw(s, 0);
    for (const length of Object.values(TIMES)) { await time.increase(length); await s.core.passPeriod(0); }
    await s.core.executeRuling(0);
    const spent = (await time.latest()) - from;
    console.log(`      full length without an appeal: ${(spent / HOUR).toFixed(1)} hours`);
    expect(spent).to.be.lessThan(jury.resolutionWindowSeconds);
  });

  it("a wallet's gas estimate is too low for the court's own step, and enough for ours", async () => {
    const s = await setup();
    await s.arbiter.connect(s.buyer).openCase(1, "", { value: await s.arbiter.courtFee() });
    await hearing(s, 0, () => VOTES.RefundBuyer);
    await time.increase(TIMES.appeal);
    await s.core.passPeriod(0);
    await expect(s.arbiter.carryOutRuling(2)).to.be.revertedWithCustomError(s.arbiter, "UnknownCase");
    const snap = await ethers.provider.send("evm_snapshot", []);
    const gasLimit = await s.core.connect(s.buyer).executeRuling.estimateGas(0);
    await (await s.core.connect(s.buyer).executeRuling(0, { gasLimit })).wait(); // looks like a success
    expect((await s.escrow.getDeal(1)).state).to.equal(4n); // still disputed
    const ours = await s.arbiter.connect(s.buyer).carryOutRuling.estimateGas(1);
    await s.arbiter.connect(s.buyer).carryOutRuling(1, { gasLimit: ours }); // also repairs the failed try
    expect((await s.escrow.getDeal(1)).state).to.equal(7n);
    console.log(`      estimates: ${gasLimit} for the court's step, ${ours} for ours`);
    await ethers.provider.send("evm_revert", [snap]);
    await expect(s.arbiter.connect(s.stranger).carryOutRuling(1)).to.changeEtherBalances([s.buyer, s.seller], [AMOUNT, 0n]); // and works without a failed try
  });

  it("the ruling cannot be burned by running it with too little gas", async () => {
    const s = await setup();
    await s.arbiter.connect(s.buyer).openCase(1, "", { value: await s.arbiter.courtFee() });
    await hearing(s, 0, () => VOTES.RefundBuyer);
    await time.increase(TIMES.appeal);
    await s.core.passPeriod(0);
    let snap = await ethers.provider.send("evm_snapshot", []), failed = 0, settled = 0;
    for (let gas = 60_000; gas <= 700_000; gas += 5_000) {
      await s.core.connect(s.seller).executeRuling(0, { gasLimit: gas }).then((t: any) => t.wait()).catch(() => null);
      if ((await s.escrow.getDeal(1)).state !== 7n) { failed++; await s.core.executeRuling(0); } else settled++;
      expect((await s.escrow.getDeal(1)).state, `gas ${gas}`).to.equal(7n);
      expect((await s.reputation.getRecord(s.seller.address)).disputesLost, `gas ${gas}`).to.equal(1);
      await ethers.provider.send("evm_revert", [snap]); snap = await ethers.provider.send("evm_snapshot", []);
    }
    console.log(`      ${failed} low-gas tries failed and were repeated, ${settled} went through`);
    expect(failed).to.be.greaterThan(0); expect(settled).to.be.greaterThan(0);
  });
});
