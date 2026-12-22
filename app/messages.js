// The exact texts users sign for the server. Shared by the app and the server so they always
// match. Each one names the action, expires, and is accepted once.
import { canonicalTerms } from "./policy.js";

export const REQUEST_LIFETIME_SECONDS = 600;

const footer = (b) => `\nexpires: ${b.expires}\nrequest: ${b.nonce}`;

// Either side can open a deal. Whoever writes the offer signs it.
export const openerOf = (b) => (b.terms?.offeredBy === "seller" ? b.seller : b.buyer);
export const dealMessage = (b) =>
  `Imshubs open deal\nopened by: ${openerOf(b)}\nbuyer: ${b.buyer}\nseller: ${b.seller}\namount (wei): ${b.amountWei}\nterms: ${canonicalTerms(b.terms)}${footer(b)}`;
export const claimMessage = (b) => `Imshubs claim name\nusername: ${b.username}\naddress: ${b.address}${footer(b)}`;
export const practiceMessage = (b) =>
  `Imshubs practice\nI allow this sample platform to add one result to my practice record.\nplatform: ${b.platform}\njob: ${b.job}\nresult: ${b.result}\nwallet: ${b.user}${footer(b)}`;
