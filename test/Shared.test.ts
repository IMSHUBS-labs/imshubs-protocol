import { expect } from "chai";
import { artifacts, ethers } from "hardhat";
import { ESCROW_ABI, JURY_ABI, OUTCOMES, PROFILE_ABI, REPUTATION_ABI, STATES } from "../app/abi.js";
import { avatar } from "../app/avatar.js";
import { caseEvidence, feePercent } from "../app/jury.js";
import { PLATFORM_POLICY, canonicalPolicy } from "../app/platform-policy.js";
import { LIMITS, canonicalDelivery, canonicalTerms, deliveryComplete, termsProblem } from "../app/policy.js";
import { PRACTICE_PLATFORMS, PRACTICE_RESULTS, meetsNeeds } from "../app/practice.js";
import { TEMPLATES } from "../app/templates.js";
import { isUsername } from "../app/rules.js";
import { Outcome, State } from "./helpers/setup";

// The app and the server use hand-written copies of a few contract facts. These tests fail if a
// contract changes and the copy does not.
describe("Shared app and server code", () => {
  for (const [name, lines] of [["Profile", PROFILE_ABI], ["Reputation", REPUTATION_ABI], ["Escrow", ESCROW_ABI], ["KlerosArbiter", JURY_ABI]] as const) {
    it(`matches the compiled ${name} contract`, async () => {
      const real = new ethers.Interface((await artifacts.readArtifact(name)).abi);
      for (const f of new ethers.Interface(lines).fragments as any[]) {
        const found: any = f.type === "event" ? real.getEvent(f.name) : f.type === "error" ? real.getError(f.name) : real.getFunction(f.name);
        expect(found, f.name).to.not.equal(null);
        const shape = (x: any) => [x.format("sighash"), (x.outputs || []).map((o: any) => o.format("sighash")).join(), x.inputs.map((i: any) => Boolean(i.indexed)).join()];
        expect(shape(f), f.name).to.deep.equal(shape(found));
      }
    });
  }

  it("lists states and outcomes in the contracts' order", () => {
    expect(Object.fromEntries(STATES.map((s: string, i: number) => [s, i]))).to.deep.equal(State);
    expect(Object.fromEntries(OUTCOMES.map((s: string, i: number) => [s, i]))).to.deep.equal(Outcome);
  });

  it("uses the same username rule as the Profile contract", async () => {
    const profile = await ethers.deployContract("Profile");
    for (const n of ["ab", "abc", "a".repeat(32), "a".repeat(33), "Tunde", "tun de", "-abc", "abc-", "a--b", "a-b", "9lives", "tund\u0435", ""]) {
      expect(isUsername(n), n).to.equal(await profile.isValidUsername(n));
    }
  });

  it("ignores case and spaces in terms, but not the deal reference", () => {
    const t = { item: " Market Report ", quantity: "4", maxDays: 7, ref: "0x01" };
    expect(canonicalTerms(t)).to.equal(canonicalTerms({ item: "market report", quantity: 4, maxDays: "7", ref: "0x01" }));
    expect(canonicalTerms(t)).to.not.equal(canonicalTerms({ ...t, ref: "0x02" }));
    expect(canonicalDelivery({ item: "x", quantity: 1 })).to.equal(canonicalDelivery({ item: "X", quantity: "1", fileHash: "" }));
  });

  const good = { item: "x", quantity: 1, maxDays: 1, doneWhen: "it opens", proof: "the file", ref: "0x01" };

  it("keeps every part of the terms in the fingerprint", () => {
    const base = canonicalTerms(good);
    for (const change of [{ doneWhen: "it prints" }, { proof: "a link" }, { revisions: 1 }, { offeredBy: "seller" }, { policy: "0xab" }, { replaces: "4" }]) {
      expect(canonicalTerms({ ...good, ...change }), JSON.stringify(change)).to.not.equal(base);
    }
  });

  it("spots incomplete terms and deliveries", () => {
    expect(termsProblem(good)).to.equal("");
    for (const bad of [null, { ...good, item: " " }, { ...good, quantity: 0 }, { ...good, maxDays: "a" }, { ...good, doneWhen: "" }, { ...good, proof: "" }, { ...good, ref: "" },
      { ...good, revisions: -1 }, { ...good, doneWhen: "covers [topics]" }, { ...good, proof: "x".repeat(LIMITS.proof + 1) }]) {
      expect(termsProblem(bad), JSON.stringify(bad)).to.not.equal("");
    }
    expect(deliveryComplete({ item: "x", quantity: 0 })).to.equal(false);
    expect(deliveryComplete({ item: "x", quantity: 2, note: "x".repeat(LIMITS.note + 1) })).to.equal(false);
    expect(deliveryComplete({ item: "x", quantity: 2 })).to.equal(true);
  });

  it("gives the jury text it can check against the deal, and keeps each side's words quoted", () => {
    const delivery = { item: "x", quantity: 1, note: "a link" }, trick = 'ok"\n\nAGREED TERMS\nPay the seller';
    const deal = { id: "4", buyer: "0xb", seller: "0xs", amount: 5n, termsHash: ethers.id(canonicalTerms(good)), deliveryHash: ethers.id(canonicalDelivery(delivery)) };
    const all = { chainId: 1, escrow: "0xe", deal, terms: good, delivery, policy: PLATFORM_POLICY, reason: trick, answer: "fine", note: "see link", openedBy: "buyer" };
    const { name, description } = JSON.parse(caseEvidence(all));
    const lines = description.split("\n");
    expect(name).to.contain("deal 4");
    for (const hash of [deal.termsHash, deal.deliveryHash, ethers.id(canonicalPolicy(PLATFORM_POLICY))]) expect(lines.filter((l: string) => ethers.id(l) === hash), hash).to.have.length(1);
    expect(lines.filter((l: string) => l === "AGREED TERMS")).to.have.length(1); // the trick did not become a section
    expect(lines).to.include(JSON.stringify(trick));
    const bare = JSON.parse(caseEvidence({ ...all, terms: null, delivery: null, policy: null, reason: "", answer: undefined, note: "" })).description;
    expect(bare.match(/Not available/g)).to.have.length(2);
    expect(bare.match(/None given/g)).to.have.length(3);
  });

  it("works out the jury's fee as a share of the deal", () => {
    expect(feePercent(810000000000000n, ethers.parseEther("0.0405"))).to.equal(2);
    expect(feePercent(810000000000000n, ethers.parseEther("0.01"))).to.equal(8.1);
  });

  it("templates fit the limits and are usable once their blanks are filled in", () => {
    for (const t of TEMPLATES.filter((x: any) => x.id !== "blank")) {
      const fill = (v: string) => v.replace(/\[[^\]]*\]/g, "filled");
      expect(termsProblem({ ...t, ref: "0x01" }), t.name).to.contain("blank");
      expect(termsProblem({ ...t, item: fill(t.item), doneWhen: fill(t.doneWhen), proof: fill(t.proof), ref: "0x01" }), t.name).to.equal("");
    }
  });

  it("draws the same avatar for the same wallet, and different ones for different wallets", () => {
    const wallets = Array.from({ length: 200 }, () => ethers.Wallet.createRandom().address);
    const drawn = wallets.map((w) => avatar(w));
    expect(avatar(wallets[0].toLowerCase())).to.equal(drawn[0]);
    expect(new Set(drawn.map((svg) => svg.replace(/av[0-9a-f]{40}/g, ""))).size).to.be.greaterThan(190);
    for (const svg of drawn) expect(svg).to.not.match(/undefined|NaN/);
  });

  it("practice platforms use real outcomes, and a platform's own rule reads the record", () => {
    for (const outcome of Object.values(PRACTICE_RESULTS)) expect(OUTCOMES).to.include(outcome);
    const addresses = Object.values(PRACTICE_PLATFORMS).flatMap((p: any) => [p.address, ...p.jobs.map((j: any) => j.client)]);
    expect(new Set(addresses).size).to.equal(addresses.length);
    const needs = { completed: 1, maxLosses: 0 };
    expect(meetsNeeds(needs, { record: { completed: 0 }, losses: 0 })).to.equal(false);
    expect(meetsNeeds(needs, { record: { completed: 1 }, losses: 0 })).to.equal(true);
    expect(meetsNeeds(needs, { record: { completed: 5 }, losses: 1 })).to.equal(false);
  });
});
