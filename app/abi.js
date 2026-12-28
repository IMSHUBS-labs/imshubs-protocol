// The contract surface used by the app, the server and the scripts. One copy, checked against the
// compiled contracts by test/Shared.test.ts.

export const STATES = ["Created", "Accepted", "Funded", "Delivered", "Disputed", "Completed", "Refunded", "Resolved", "Cancelled"];
export const OUTCOMES = ["Completed", "DisputeWon", "DisputeLost", "Defaulted"];

const RECORD = "(uint32 completed, uint32 disputesWon, uint32 disputesLost, uint32 defaulted, uint32 counterparties, uint96 value)";
const DEAL =
  "(address platform, address buyer, address seller, address arbiter, uint256 amount, bytes32 termsHash, bytes32 deliveryHash, uint64 deliveryWindow, uint64 releaseWindow, uint64 deadline, uint64 responseDeadline, bool responded, uint8 state)";

export const PROFILE_ABI = [
  "function createProfile(string username, string profileURI)",
  "function getProfile(address user) view returns ((string username, string profileURI, uint64 createdAt))",
  "function hasProfile(address user) view returns (bool)",
  "function ownerOfUsername(string username) view returns (address)",
  "error ProfileAlreadyExists()",
  "error ProfileNotFound()",
  "error InvalidUsername()",
  "error UsernameTaken()",
];

export const REPUTATION_ABI = [
  "function getReputation(address user) view returns (uint256)",
  "function getOutcomeCount(address user) view returns (uint256)",
  `function getRecord(address user) view returns (${RECORD})`,
  "function platformName(address platform) view returns (string)",
  "function COMPLETED_POINTS() view returns (uint256)",
  "function DISPUTE_WON_POINTS() view returns (uint256)",
  "function LOSS_POINTS() view returns (uint256)",
  "function recordOutcome(address user, address counterparty, address platform, uint8 outcome, uint256 value, bytes32 contextHash)",
  "event ReputationUpdated(address indexed user, address indexed platform, address indexed reporter, address counterparty, uint8 outcome, uint256 value, bytes32 contextHash, uint256 newScore)",
];

export const ESCROW_ABI = [
  "function createEscrow(address buyer, address seller, uint256 amount, bytes32 termsHash, uint64 deliveryWindow, uint64 releaseWindow) returns (uint256)",
  "function acceptDeal(uint256 escrowId)",
  "function fundEscrow(uint256 escrowId) payable",
  "function cancel(uint256 escrowId)",
  "function markDelivered(uint256 escrowId, bytes32 deliveryHash)",
  "function release(uint256 escrowId)",
  "function refund(uint256 escrowId)",
  "function reclaimUndelivered(uint256 escrowId)",
  "function claimAfterDeadline(uint256 escrowId)",
  "function raiseDispute(uint256 escrowId, string reason)",
  "function answerDispute(uint256 escrowId, string statement)",
  "function resolveDispute(uint256 escrowId, address winner)",
  "function claimExpiredDispute(uint256 escrowId)",
  "function withdraw()",
  "function pendingWithdrawals(address) view returns (uint256)",
  "function nextEscrowId() view returns (uint256)",
  "function minAmount() view returns (uint256)",
  "function MAX_STATEMENT_LENGTH() view returns (uint256)",
  `function getDeal(uint256 escrowId) view returns (${DEAL})`,
  "event EscrowCreated(uint256 indexed escrowId, address indexed buyer, address indexed seller, address platform, address arbiter, uint256 amount, bytes32 termsHash)",
  "event DisputeRaised(uint256 indexed escrowId, address indexed arbiter, string reason)",
  "event DisputeAnswered(uint256 indexed escrowId, string statement)",
  "error NotApprovedPlatform()",
  "error NoArbiter()",
  "error InvalidParties()",
  "error InvalidAmount()",
  "error InvalidWindow()",
  "error InvalidDelivery()",
  "error StatementTooLong()",
  "error UnknownEscrow()",
  "error WrongState(uint8 current)",
  "error NotBuyer()",
  "error NotSeller()",
  "error NotParty()",
  "error NotArbiter()",
  "error WrongFundingAmount()",
  "error DeadlineNotReached()",
  "error DeadlinePassed()",
  "error AwaitingResponse()",
  "error AlreadyAnswered()",
  "error InvalidWinner()",
  "error NothingToWithdraw()",
];

// contracts/arbitration/KlerosArbiter.sol, for platforms whose arbiter is a jury.
export const JURY_ABI = [
  "function openCase(uint256 escrowId, string evidence) payable returns (uint256)",
  "function carryOutRuling(uint256 escrowId)",
  "function courtFee() view returns (uint256)",
  "function courtSettings() view returns (bytes)",
  "function getCase(uint256 escrowId) view returns ((uint256 disputeId, address openedBy, bool ruled, uint8 ruling))",
  "error NotThisArbiter()",
  "error NotDisputed()",
  "error NotParty()",
  "error AwaitingAnswer()",
  "error ArbiterTimeOver()",
  "error CaseAlreadyOpen()",
  "error FeeTooLow(uint256 needed)",
  "error AlreadyRuled()",
  "error RulingNotCarriedOut()",
];
