import { expect } from "chai";
import { runAgents } from "../scripts/agents/run";

describe("Agent flow", function () {
  it("a completed deal raises the seller's portable score and a lost dispute lowers it", async function () {
    const result = await runAgents();
    expect(result.scoreAfterDeal).to.be.greaterThan(0n);
    expect(result.scoreAfterDispute).to.be.lessThan(result.scoreAfterDeal);
  });
});
