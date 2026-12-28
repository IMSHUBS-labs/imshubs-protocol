// Deal terms, delivery notes and the buyer agent's rules. No imports, so the web app, the server
// and the scripts run exactly the same code. The agent is a transparent rule set, not a language
// model. It only advises: it compares the terms with what the seller says was delivered, so it
// can never prove a delivery happened. The buyer decides, and a dispute goes to the arbiter.

const text = (v) => String(v ?? "").trim();

// The longest each written part can be.
export const LIMITS = { item: 120, doneWhen: 500, proof: 300, note: 300, caseNote: 500 };

// `offeredBy` says who wrote the offer. `policy` is the fingerprint of the platform policy both
// sides accept. `replaces` is the number of an earlier deal these terms change.
// `ref` is random. It makes every deal's hash unique and impossible to guess from the terms.
export function canonicalTerms(terms) {
  return JSON.stringify({
    item: text(terms.item).toLowerCase(),
    quantity: Number(terms.quantity),
    maxDays: Number(terms.maxDays),
    doneWhen: text(terms.doneWhen),
    proof: text(terms.proof),
    revisions: Number(terms.revisions || 0),
    offeredBy: terms.offeredBy === "seller" ? "seller" : "buyer",
    policy: text(terms.policy).toLowerCase(),
    replaces: text(terms.replaces),
    ref: text(terms.ref),
  });
}

// `fileHash` is the hash of the delivered file, so a buyer can check they received that exact file.
// `note` is any other proof the terms ask for, such as a link or a tracking number.
export function canonicalDelivery(delivery) {
  return JSON.stringify({
    item: text(delivery.item).toLowerCase(),
    quantity: Number(delivery.quantity),
    fileHash: text(delivery.fileHash).toLowerCase(),
    note: text(delivery.note),
  });
}

const positive = (v) => Number.isFinite(Number(v)) && Number(v) > 0;
const fits = (part, v) => text(v).length <= LIMITS[part];

// Why these terms cannot be used yet, or "" if they can.
export function termsProblem(t) {
  if (!t || !text(t.item)) return "Say what is being delivered";
  if (!positive(t.quantity)) return "Enter a quantity";
  if (!positive(t.maxDays)) return "Enter the number of days to deliver";
  if (!text(t.doneWhen)) return "Say what counts as done";
  if (!text(t.proof)) return "Say what proof of delivery is needed";
  if (!Number.isInteger(Number(t.revisions || 0)) || Number(t.revisions || 0) < 0) return "Enter a whole number of revisions";
  if ([t.item, t.doneWhen, t.proof].some((v) => /\[[^\]]*\]/.test(text(v)))) return "Fill in every blank shown in [square brackets]";
  for (const part of ["item", "doneWhen", "proof"]) if (!fits(part, t[part])) return `Keep each answer short: ${LIMITS[part]} characters at most`;
  return text(t.ref) ? "" : "Incomplete terms";
}
export const deliveryComplete = (d) => Boolean(d && text(d.item) && positive(d.quantity) && fits("item", d.item) && fits("note", d.note));

export function evaluateDelivery(terms, delivery) {
  if (!delivery) return { action: "wait", reasons: ["the delivery details are not available"] };
  const reasons = [];
  if (text(delivery.item).toLowerCase() !== text(terms.item).toLowerCase()) {
    reasons.push(`item is "${text(delivery.item)}" but "${text(terms.item)}" was agreed`);
  }
  if (Number(delivery.quantity) < Number(terms.quantity)) {
    reasons.push(`quantity is ${delivery.quantity} but ${terms.quantity} was agreed`);
  }
  if (reasons.length) return { action: "dispute", reasons };
  if (text(terms.proof) && !text(delivery.note) && !text(delivery.fileHash)) {
    return { action: "ask", reasons: [`the seller gave no proof, and the terms ask for: ${text(terms.proof)}`] };
  }
  return { action: "release", reasons: ["what the seller reports matches the agreed terms"] };
}
