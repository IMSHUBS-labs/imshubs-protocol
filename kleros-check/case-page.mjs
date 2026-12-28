// Checks that Kleros's own toolkit accepts the question and the evidence jurors would see.
import assert from "node:assert";
import fs from "node:fs";
import { createRequire } from "node:module";
import { caseEvidence } from "../app/jury.js";
const kleros = (file) => createRequire(import.meta.url)(`./node_modules/@kleros/kleros-sdk/lib/src/dataMappings/utils/${file}.js`);
const { populateTemplate } = kleros("populateTemplate"), { EvidenceSchema } = kleros("disputeDetailsSchema");

const { template, networks } = JSON.parse(fs.readFileSync(new URL("../deployments/jury.json", import.meta.url)));
const example = "/ipfs/QmYoUzD34KVAP5VX1iXyMmGhVKgR1LgxfpemhakqxFScW5"; // a Kleros court policy, used only as a valid address
for (const { chainId, court } of Object.values(networks)) {
  const page = { ...template, policyURI: example, arbitratorChainID: chainId, arbitratorAddress: court };
  assert.deepEqual(populateTemplate(JSON.stringify(page), {}).answers.map((a) => Number(a.id)), [0, 1, 2]); // 0, "refuse to decide", is added by Kleros
  for (const missing of ["question", "policyURI"]) assert.throws(() => populateTemplate(JSON.stringify({ ...page, [missing]: undefined }), {}), `a page without ${missing} should be refused`);
}
const zero = `0x${"0".repeat(64)}`;
EvidenceSchema.parse(JSON.parse(caseEvidence({ chainId: 1, escrow: "0xe", deal: { id: 1, buyer: "0xb", seller: "0xs", amount: 1n, termsHash: zero, deliveryHash: zero }, openedBy: "buyer" })));
console.log("QUESTION AND EVIDENCE ACCEPTED by the Kleros toolkit");
