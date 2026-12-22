import { expect } from "chai";
import { runAgents } from "../scripts/agents/run";
import { evaluateDelivery } from "../app/policy.js";

describe("Buyer agent rules", function () {
  const terms = { item: "Market report", quantity: 4, maxDays: 7, ref: "0x01" };
  const action = (delivery: unknown) => evaluateDelivery(terms, delivery).action;

  it("suggests release when the seller's report matches, or is more than agreed", function () {
    expect(action({ item: " market REPORT ", quantity: 4 })).to.equal("release");
    expect(action({ item: "market report", quantity: 5 })).to.equal("release");
  });

  it("suggests a dispute for a short delivery or the wrong item", function () {
    expect(action({ item: "market report", quantity: 3 })).to.equal("dispute");
    expect(action({ item: "other item", quantity: 4 })).to.equal("dispute");
  });

  it("asks for proof when the terms need some and none was given", function () {
    const needsProof = { ...terms, proof: "The final file" };
    expect(evaluateDelivery(needsProof, { item: "market report", quantity: 4 }).action).to.equal("ask");
    expect(evaluateDelivery(needsProof, { item: "market report", quantity: 4, note: "https://example.com/report" }).action).to.equal("release");
    expect(evaluateDelivery(needsProof, { item: "market report", quantity: 4, fileHash: "0x01" }).action).to.equal("release");
    expect(evaluateDelivery(needsProof, { item: "market report", quantity: 1 }).action).to.equal("dispute");
  });

  it("does not guess when the details are missing", function () {
    expect(action(null)).to.equal("wait");
  });
});

describe("Agent flow", function () {
  it("a cheating seller can rebuild its score, but the loss stays on record", async function () {
    const { score, record } = await runAgents();
    expect(score).to.equal(20n);
    expect(record.completed).to.equal(2n);
    expect(record.disputesLost).to.equal(1n);
  });
});
