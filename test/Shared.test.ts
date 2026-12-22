import { expect } from "chai";
import { artifacts, ethers } from "hardhat";
import { ESCROW_ABI, OUTCOMES, PROFILE_ABI, REPUTATION_ABI, STATES } from "../app/abi.js";
import { canonicalDelivery, canonicalTerms, deliveryComplete, termsComplete } from "../app/policy.js";
import { isUsername } from "../app/rules.js";
import { Outcome, State } from "./helpers/setup";

// The app and the server use hand-written copies of a few contract facts. These tests fail if a
// contract changes and the copy does not.
describe("Shared app and server code", () => {
  for (const [name, lines] of [["Profile", PROFILE_ABI], ["Reputation", REPUTATION_ABI], ["Escrow", ESCROW_ABI]] as const) {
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

  it("spots incomplete terms and deliveries", () => {
    expect(termsComplete({ item: "x", quantity: 1, maxDays: 1, ref: "0x01" })).to.equal(true);
    for (const bad of [null, { item: " ", quantity: 1, maxDays: 1, ref: "r" }, { item: "x", quantity: 0, maxDays: 1, ref: "r" }, { item: "x", quantity: 1, maxDays: "a", ref: "r" }, { item: "x", quantity: 1, maxDays: 1 }]) {
      expect(termsComplete(bad)).to.equal(false);
    }
    expect(deliveryComplete({ item: "x", quantity: 0 })).to.equal(false);
    expect(deliveryComplete({ item: "x", quantity: 2 })).to.equal(true);
  });
});
