// The exact texts users sign. Shared by the web app and the worker so they always match.
import { canonicalTerms } from "./policy.js";

export const dealMessage = (b) =>
  `Imshubs open deal\nbuyer: ${b.buyer}\nseller: ${b.seller}\namount (wei): ${b.amountWei}\nterms: ${canonicalTerms(b.terms)}`;
export const deliveryMessage = (b) =>
  `Imshubs delivery\ndeal: ${b.id}\nitem: ${b.delivery.item}\nquantity: ${b.delivery.quantity}\ndays: ${b.delivery.days}`;
export const claimMessage = (b) => `Imshubs claim name\nusername: ${b.username}\naddress: ${b.address}`;
