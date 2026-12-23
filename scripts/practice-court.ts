import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import jury from "../deployments/jury.json";
import { deployJury, deployProtocol, startDeal, newRef } from "./lib/protocol";

// Practice for the jury: five disputes on a local chain, with a stand-in court where we give the
// rulings. Prints what each side gets. Run: npm run jury:practice

const AMOUNT = ethers.parseEther("0.01"), FEE = ethers.parseEther("0.00081");
const eth = (wei: bigint) => `${ethers.formatEther(wei)} ETH`;
const RULINGS = ["no decision", "refund the buyer", "pay the seller"];

async function main() {
  const [owner, platform, buyer, seller, anyone] = await ethers.getSigners();
  const { reputation, escrow } = await deployProtocol(owner.address, jury.resolutionWindowSeconds);
  const court = await ethers.deployContract("PracticeCourt", [FEE]);
  const arbiter = await deployJury(escrow, await court.getAddress(), await court.getAddress(), "31337");
  await reputation.approvePlatform(platform.address, "Practice platform", await arbiter.getAddress());
  console.log(`Practice court ready. ${jury.jurors} jurors, fee ${eth(FEE)} a case, ${jury.resolutionWindowSeconds / 86400} days to rule.`);

  const received = async (who: any, from: number) => { // everything the escrow paid this side since `from`
    let total = 0n;
    for (let b = from + 1; b <= await ethers.provider.getBlockNumber(); b++) total += (await ethers.provider.getBalance(who.address, b)) - (await ethers.provider.getBalance(who.address, b - 1));
    return total;
  };
  async function dispute(title: string, complaint: string, answer: string | null) {
    console.log(`\n${title}`);
    const id = await startDeal(escrow, platform, buyer, seller, AMOUNT, { item: "logo", quantity: 1, maxDays: 7, doneWhen: "A blue logo that opens as SVG and PNG", proof: "The two files", ref: newRef() });
    await escrow.connect(seller).markDelivered(id, ethers.id(`files for ${id}`));
    await escrow.connect(buyer).raiseDispute(id, complaint);
    console.log(`  buyer:  "${complaint}"`);
    if (answer) { await escrow.connect(seller).answerDispute(id, answer); console.log(`  seller: "${answer}"`); }
    else { await time.increaseTo((await escrow.getDeal(id)).responseDeadline + 1n); console.log("  seller: did not answer in time"); }
    await arbiter.connect(buyer).openCase(id, { value: await arbiter.courtFee() });
    return { id, caseId: (await arbiter.getCase(id)).disputeId };
  }
  async function rule(caseId: bigint, votes: number[]) {
    for (const [i, v] of votes.entries()) { await court.vote(caseId, v); console.log(`  jury${i ? " after an appeal" : ""}: ${RULINGS[v]}`); }
    await court.closeAppeals(caseId);
    const from = await ethers.provider.getBlockNumber();
    await court.connect(anyone).executeRuling(caseId);
    return from;
  }
  const show = async (from: number, sides = [buyer, seller]) => console.log(`  paid out: buyer ${eth(await received(sides[0], from))}, seller ${eth(await received(sides[1], from))}`);

  const one = await dispute("1. The work does not match", "The logo is red, the terms say blue", "I liked red better");
  await show(await rule(one.caseId, [1]));

  const two = await dispute("2. The work is fine, the buyer changed their mind", "I do not want it any more", "It matches every point in the terms");
  await show(await rule(two.caseId, [2]));

  const three = await dispute("3. An appeal changes the result", "One file is missing", "Both files were sent, see the proof");
  await show(await rule(three.caseId, [1, 2]));

  const four = await dispute("4. The seller stays silent and the jury cannot decide", "The files do not open", null);
  await rule(four.caseId, [0]);
  await time.increaseTo((await escrow.getDeal(four.id)).deadline + 1n);
  const before = await ethers.provider.getBlockNumber();
  await escrow.connect(anyone).claimExpiredDispute(four.id).then(() => { throw new Error("a stranger could split the money"); }, () => null);
  await escrow.connect(seller).claimExpiredDispute(four.id);
  const received4 = [await received(buyer, before), await received(seller, before)];
  console.log(`  after the time limit, split evenly: buyer ${eth(received4[0])}, seller about ${eth(AMOUNT / 2n)} less the network fee`);

  const five = await dispute("5. They settle while the jury is working", "The blue is too dark", "You are right, here is your refund");
  await escrow.connect(seller).refund(five.id);
  await rule(five.caseId, [2]);
  console.log(`  the ruling changed nothing: the seller had already refunded the buyer`);

  for (const [name, who] of [["buyer", buyer], ["seller", seller]] as const) {
    const r = await reputation.getRecord(who.address);
    console.log(`${name === "buyer" ? "\nRecords\n" : ""}  ${name}: disputes won ${r.disputesWon}, lost ${r.disputesLost}`);
  }
  if ((await ethers.provider.getBalance(escrow)) !== 0n || (await ethers.provider.getBalance(arbiter)) !== 0n) throw new Error("money was left behind");
  console.log("  nothing left in the escrow or the connector");
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
