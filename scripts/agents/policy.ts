import { id } from "ethers";

// The buyer agent's decision policy. It is a transparent rule set, not a language model:
// it compares what was delivered with the agreed terms and either releases the funds or disputes.

export interface Terms {
  item: string;
  quantity: number;
  maxDays: number;
}

export interface Delivery {
  item: string;
  quantity: number;
  days: number;
  termsHash: string; // the seller confirms which terms it is delivering against
}

export interface Decision {
  action: "release" | "dispute";
  reasons: string[];
}

export function hashTerms(terms: Terms): string {
  return id(JSON.stringify({ item: terms.item.trim().toLowerCase(), quantity: terms.quantity, maxDays: terms.maxDays }));
}

export function evaluateDelivery(terms: Terms, delivery: Delivery): Decision {
  const reasons: string[] = [];

  if (delivery.termsHash !== hashTerms(terms)) reasons.push("delivery refers to different terms than the ones agreed");
  if (delivery.item.trim().toLowerCase() !== terms.item.trim().toLowerCase()) {
    reasons.push(`item is "${delivery.item}" but "${terms.item}" was agreed`);
  }
  if (delivery.quantity < terms.quantity) {
    reasons.push(`quantity is ${delivery.quantity} but ${terms.quantity} was agreed`);
  }
  if (delivery.days > terms.maxDays) {
    reasons.push(`delivered in ${delivery.days} days but the limit was ${terms.maxDays}`);
  }

  return reasons.length === 0 ? { action: "release", reasons: ["delivery matches the agreed terms"] } : { action: "dispute", reasons };
}
