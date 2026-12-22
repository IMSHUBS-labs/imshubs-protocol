// The "See it move" demo: two sample platforms that share one practice record. They are not real
// companies. The practice record is a separate copy of the Reputation contract, so nothing here
// can touch a member's real record. Used by the page, the server and the setup script.

export const PRACTICE_RESULTS = { delivered: "Completed", missed: "Defaulted" };

// Bigger jobs show what a platform can do with a record it reads: `needs` is that platform's own rule.
export const PRACTICE_PLATFORMS = {
  a: {
    name: "Platform A", kind: "Design jobs", address: "0xa0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0",
    jobs: [
      { id: "logo", title: "Design a logo", client: "0xa1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1" },
      { id: "flyer", title: "Design an event flyer", client: "0xa2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2" },
    ],
  },
  b: {
    name: "Platform B", kind: "Writing jobs", address: "0xb0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0",
    jobs: [
      { id: "page", title: "Write a product page", client: "0xb1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1" },
      { id: "campaign", title: "Write a launch campaign", client: "0xb2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2", needs: { completed: 1, maxLosses: 0 } },
    ],
  },
};

export const findJob = (platform, job) => {
  const p = Object.hasOwn(PRACTICE_PLATFORMS, platform) ? PRACTICE_PLATFORMS[platform] : null;
  const j = p?.jobs.find((x) => x.id === job);
  return j ? { platform: p, job: j } : null;
};
export const meetsNeeds = (needs, { record, losses }) => !needs || (record.completed >= needs.completed && losses <= needs.maxLosses);
// Saved on-chain with the result, so the page can show which job it was.
export const jobContext = (platform, job) => `Imshubs practice job: ${platform}/${job}`;
