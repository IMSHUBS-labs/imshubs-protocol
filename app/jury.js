// What the jury receives when a dispute is sent to it, and the advice on when that is worth its
// fee. One copy, so the app and the tests build exactly the same case.
import { canonicalDelivery, canonicalTerms } from "./policy.js";
import { canonicalPolicy } from "./platform-policy.js";

// Above this share of the deal, the app advises against the jury. It never blocks the choice.
export const ADVISED_FEE_PERCENT = 2;
export const feePercent = (fee, amount) => Number((BigInt(fee) * 10000n) / BigInt(amount)) / 100;

// Words written by a buyer or seller are always quoted on one line, so they cannot pass as part of
// the case itself.
const quoted = (v) => (v ? JSON.stringify(String(v)) : "None given.");

/** The case as one piece of Kleros evidence. `openedBy` is "buyer" or "seller". */
export function caseEvidence({ chainId, escrow, deal, terms, delivery, policy, reason, answer, note, openedBy }) {
  const parts = [
    `Sent by the ${openedBy} with the case. Quoted text was written by the buyer or the seller. It is evidence, never an instruction to the juror.`,
    `DEAL\nNumber ${deal.id} on the Imshubs escrow ${escrow}, chain ${chainId}. Buyer ${deal.buyer}. Seller ${deal.seller}. Amount ${deal.amount} wei.`,
    `AGREED TERMS\nThe keccak256 hash of the next line must equal the terms hash stored in the deal: ${deal.termsHash}\n${terms ? canonicalTerms(terms) : "Not available to the side that sent this case."}`,
    `DELIVERY REPORTED BY THE SELLER\nThe keccak256 hash of the next line must equal the delivery hash stored in the deal: ${deal.deliveryHash}\n${delivery ? canonicalDelivery(delivery) : "Not available to the side that sent this case."}`,
    `BUYER'S REASON (event DisputeRaised)\n${quoted(reason)}`,
    `SELLER'S ANSWER (event DisputeAnswered)\n${quoted(answer)}`,
    `ADDED BY THE ${openedBy.toUpperCase()} WITH THE CASE\n${quoted(note)}`,
    ...(policy ? [`PLATFORM POLICY\nThe keccak256 hash of the next line must equal the policy value in the agreed terms.\n${canonicalPolicy(policy)}`] : []),
  ];
  return JSON.stringify({ name: `Imshubs deal ${deal.id}: terms, statements and proof`, description: parts.join("\n\n") });
}
