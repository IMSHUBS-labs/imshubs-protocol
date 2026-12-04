import { expect } from "chai";
import { runAgents } from "../scripts/agents/run";
import { Delivery, Terms, evaluateDelivery, hashTerms } from "../scripts/agents/policy";

describe("Buyer agent policy", function () {
  const terms: Terms = { item: "Market report", quantity: 4, maxDays: 7 };
  const good = (): Delivery => ({ item: "market report", quantity: 4, days: 5, termsHash: hashTerms(terms) });

  it("releases when the delivery matches the terms", function () {
    expect(evaluateDelivery(terms, good()).action).to.equal("release");
  });

  it("disputes a short delivery", function () {
    expect(evaluateDelivery(terms, { ...good(), quantity: 3 }).action).to.equal("dispute");
  });

  it("disputes a late delivery", function () {
    expect(evaluateDelivery(terms, { ...good(), days: 9 }).action).to.equal("dispute");
  });

  it("disputes the wrong item", function () {
    expect(evaluateDelivery(terms, { ...good(), item: "other item" }).action).to.equal("dispute");
  });

  it("disputes a delivery that refers to different terms", function () {
    const other: Terms = { item: "Market report", quantity: 1, maxDays: 7 };
    expect(evaluateDelivery(terms, { ...good(), termsHash: hashTerms(other) }).action).to.equal("dispute");
  });

  it("accepts more than the agreed quantity", function () {
    expect(evaluateDelivery(terms, { ...good(), quantity: 5 }).action).to.equal("release");
  });
});

describe("Agent flow", function () {
  it("a cheating seller loses its score, then rebuilds it through honest deliveries", async function () {
    const result = await runAgents();
    expect(result.scoreAfterDispute).to.equal(0n);
    expect(result.scoreAfterDeal).to.be.greaterThan(0n);
  });
});
