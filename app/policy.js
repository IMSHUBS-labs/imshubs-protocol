// Deal terms, delivery notes and the buyer agent's rules. No imports, so the web app, the server
// and the scripts run exactly the same code. The agent is a transparent rule set, not a language
// model. It only advises: it compares the terms with what the seller says was delivered, so it
// can never prove a delivery happened. The buyer decides, and a dispute goes to the arbiter.

const text = (v) => String(v ?? "").trim();

// `ref` is random. It makes every deal's hash unique and impossible to guess from the terms.
export function canonicalTerms(terms) {
  return JSON.stringify({
    item: text(terms.item).toLowerCase(),
    quantity: Number(terms.quantity),
    maxDays: Number(terms.maxDays),
    ref: text(terms.ref),
  });
}

// `fileHash` is the hash of the delivered file, so a buyer can check they received that exact file.
export function canonicalDelivery(delivery) {
  return JSON.stringify({
    item: text(delivery.item).toLowerCase(),
    quantity: Number(delivery.quantity),
    fileHash: text(delivery.fileHash).toLowerCase(),
  });
}

const positive = (v) => Number.isFinite(Number(v)) && Number(v) > 0;
export const termsComplete = (t) => Boolean(t && text(t.item) && text(t.ref) && positive(t.quantity) && positive(t.maxDays));
export const deliveryComplete = (d) => Boolean(d && text(d.item) && positive(d.quantity));

export function evaluateDelivery(terms, delivery) {
  if (!delivery) return { action: "wait", reasons: ["the delivery details are not available"] };
  const reasons = [];
  if (text(delivery.item).toLowerCase() !== text(terms.item).toLowerCase()) {
    reasons.push(`item is "${text(delivery.item)}" but "${text(terms.item)}" was agreed`);
  }
  if (Number(delivery.quantity) < Number(terms.quantity)) {
    reasons.push(`quantity is ${delivery.quantity} but ${terms.quantity} was agreed`);
  }
  return reasons.length === 0
    ? { action: "release", reasons: ["what the seller reports matches the agreed terms"] }
    : { action: "dispute", reasons };
}
