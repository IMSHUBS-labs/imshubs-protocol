// The policy of the platform that runs this app's deals. Its fingerprint goes into the terms of
// every deal, so both sides can prove which version they agreed to. To change the policy, edit the
// text and raise the version: deals already open keep the version they started with.
export const PLATFORM_POLICY = {
  platform: "Imshubs Demo",
  version: "1",
  text: `1. This is a test platform. Use test money only.
2. The terms written on a deal decide what was agreed. Private messages do not change them.
3. A deal starts only when the seller has accepted it and the buyer has paid into the escrow.
4. The seller delivers what the terms describe, on time, with the proof the terms ask for.
5. The buyer checks the delivery before the date shown on the deal, then releases the payment or disputes it.
6. Revisions listed in the terms are included in the price. They happen before the buyer's checking time ends.
7. In a dispute, each side gives its account once. The arbiter judges only against the written terms and the proof given in time.
8. The arbiter steps aside if they know either side.
9. The arbiter awards the full amount to one side. Both sides can still agree on a refund or a release before then.
10. Terms and dispute statements are public. Do not put private details in them.`,
};
export const canonicalPolicy = ({ platform, version, text }) => JSON.stringify({ platform, version, text });
