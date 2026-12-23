// Checks that Kleros's own toolkit accepts the question jurors would see.
import assert from "node:assert";
import fs from "node:fs";
import { createRequire } from "node:module";
const { populateTemplate } = createRequire(import.meta.url)("./node_modules/@kleros/kleros-sdk/lib/src/dataMappings/utils/populateTemplate.js");

const { template, networks } = JSON.parse(fs.readFileSync(new URL("../deployments/jury.json", import.meta.url)));
const example = "/ipfs/QmYoUzD34KVAP5VX1iXyMmGhVKgR1LgxfpemhakqxFScW5"; // a Kleros court policy, used only as a valid address
for (const { chainId, court } of Object.values(networks)) {
  const page = { ...template, policyURI: example, arbitratorChainID: chainId, arbitratorAddress: court };
  assert.deepEqual(populateTemplate(JSON.stringify(page), {}).answers.map((a) => Number(a.id)), [0, 1, 2]); // 0, "refuse to decide", is added by Kleros
  for (const missing of ["question", "policyURI"]) assert.throws(() => populateTemplate(JSON.stringify({ ...page, [missing]: undefined }), {}), `a page without ${missing} should be refused`);
}
console.log("CASE PAGE ACCEPTED by the Kleros toolkit");
