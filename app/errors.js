// Plain words for the contracts' own refusals. Shared by the app and the server.
const REASONS = {
  InvalidParties: "The buyer, seller, platform and arbiter must all be different people.",
  InvalidAmount: "The amount is below the smallest deal the escrow accepts.",
  InvalidWindow: "The delivery time is outside the allowed limits.",
  NotApprovedPlatform: "This platform is not approved to open deals.",
  NoArbiter: "This platform has not named an arbiter yet.",
  WrongState: "This deal has already moved on. Refresh to see where it is now.",
  DeadlinePassed: "The time for this step has ended.",
  DeadlineNotReached: "It is too early for this step.",
  AwaitingResponse: "The seller still has time to answer.",
  AwaitingAnswer: "The seller still has time to answer.",
  ArbiterTimeOver: "The time to rule on this deal has ended.",
  NotDisputed: "This deal is no longer in dispute. Refresh to see where it is now.",
  CaseAlreadyOpen: "This deal is already with the jury.",
  AlreadyRuled: "This ruling has already been carried out. Refresh to see the result.",
  RulingNotCarriedOut: "The ruling did not go through. Nothing was lost. Try again.",
  FeeTooLow: "The court's fee has just gone up. Nothing was sent. Try again to see the new fee.",
  UsernameTaken: "That username is already taken. Try another one.",
  ProfileAlreadyExists: "This wallet already has a profile.",
};

/** The contract's reason in plain words, or null if the contract did not give one. */
export function contractReason(error) {
  let name = null;
  for (let e = error; e && !name; e = e.cause) name = e.data?.errorName ?? null;
  return name ? REASONS[name] || `The contract refused this step (${name}).` : null;
}
