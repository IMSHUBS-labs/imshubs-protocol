import { expect } from "chai";
import { runAgents } from "../scripts/agents/run";

describe("Agent flow", function () {
  it("completed deals raise the seller's portable score and a dispute won raises it further", async function () {
    const result = await runAgents();
    expect(result.scoreAfterDeal).to.be.greaterThan(0n);
    expect(result.scoreAfterDispute).to.be.greaterThan(result.scoreAfterDeal);
  });
});
