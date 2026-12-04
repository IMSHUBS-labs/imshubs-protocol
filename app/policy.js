// The buyer agent's decision rules. Plain JavaScript with no imports, so the web app and the
// server run exactly the same code. It is a transparent rule set, not a language model.

export function canonicalTerms(terms) {
  return JSON.stringify({
    item: String(terms.item).trim().toLowerCase(),
    quantity: Number(terms.quantity),
    maxDays: Number(terms.maxDays),
  });
}

export function evaluateDelivery(terms, delivery) {
  if (!delivery) return { action: "dispute", reasons: ["nothing was delivered"] };
  const reasons = [];
  if (String(delivery.item).trim().toLowerCase() !== String(terms.item).trim().toLowerCase()) {
    reasons.push(`item is "${delivery.item}" but "${terms.item}" was agreed`);
  }
  if (Number(delivery.quantity) < Number(terms.quantity)) {
    reasons.push(`quantity is ${delivery.quantity} but ${terms.quantity} was agreed`);
  }
  if (Number(delivery.days) > Number(terms.maxDays)) {
    reasons.push(`delivered in ${delivery.days} days but the limit was ${terms.maxDays}`);
  }
  return reasons.length === 0
    ? { action: "release", reasons: ["delivery matches the agreed terms"] }
    : { action: "dispute", reasons };
}
