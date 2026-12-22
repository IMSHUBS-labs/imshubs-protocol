// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Address} from "@openzeppelin/contracts/utils/Address.sol";
import {IEscrow} from "./interfaces/IEscrow.sol";
import {IReputation} from "./interfaces/IReputation.sol";

/// @title Escrow
/// @notice Non-custodial escrow for deals opened by approved platforms. Funds are held by the
///         contract, never by the platform. Settled deals feed the shared Reputation registry.
///
///         The usual path:
///           platform createEscrow -> seller acceptDeal -> buyer fundEscrow
///           -> seller markDelivered -> buyer release
///
///         When something goes wrong:
///           - nobody accepts or funds in time: anyone can cancel the offer
///           - the seller does not deliver in time: the buyer takes a full refund
///           - the seller cannot deliver, or both agree to stop: the seller refunds the buyer
///           - the buyer goes quiet after delivery: the seller collects after the release window
///           - the buyer disputes the delivery: the seller answers, then the arbiter rules
///           - the arbiter never rules: the funds are split evenly
///
///         `Deal.deadline` always means "the current step ends here": Created and Accepted, the
///         offer expires; Funded, delivery is due; Delivered, the buyer's check ends; Disputed,
///         the arbiter's time ends.
contract Escrow is IEscrow, ReentrancyGuard {
    uint64 public constant MIN_WINDOW = 1 hours;
    uint64 public constant MAX_WINDOW = 90 days;
    /// @notice How long an offer stays open for the seller to accept and the buyer to fund.
    uint64 public constant OFFER_WINDOW = 7 days;
    /// @notice Longest dispute reason or answer, in bytes.
    uint256 public constant MAX_STATEMENT_LENGTH = 1000;

    IReputation public immutable reputation;
    /// @notice Smallest deal the escrow accepts.
    uint256 public immutable minAmount;
    /// @notice How long the seller has to answer a dispute before the arbiter may rule without it.
    uint64 public immutable responseWindow;
    /// @notice How long the arbiter has after that before the funds can be split.
    uint64 public immutable resolutionWindow;

    uint256 public nextEscrowId = 1;
    mapping(uint256 => Deal) private _deals;

    /// @notice Payouts that could not be pushed (for example a recipient that rejects ETH).
    mapping(address => uint256) public pendingWithdrawals;

    event EscrowCreated(
        uint256 indexed escrowId,
        address indexed buyer,
        address indexed seller,
        address platform,
        address arbiter,
        uint256 amount,
        bytes32 termsHash
    );
    event DealAccepted(uint256 indexed escrowId);
    event EscrowFunded(uint256 indexed escrowId, uint64 deliveryDeadline);
    event DeliveryMarked(uint256 indexed escrowId, bytes32 deliveryHash, uint64 releaseDeadline);
    event EscrowReleased(uint256 indexed escrowId);
    event EscrowClaimedAfterDeadline(uint256 indexed escrowId);
    event EscrowRefunded(uint256 indexed escrowId);
    event EscrowReclaimed(uint256 indexed escrowId);
    event DisputeRaised(uint256 indexed escrowId, address indexed arbiter, string reason);
    event DisputeAnswered(uint256 indexed escrowId, string statement);
    event DisputeResolved(uint256 indexed escrowId, address indexed winner);
    event DisputeExpired(uint256 indexed escrowId);
    event EscrowCancelled(uint256 indexed escrowId);
    event ReputationSkipped(uint256 indexed escrowId, address indexed user);
    event PayoutDeferred(address indexed to, uint256 amount);
    event Withdrawn(address indexed to, uint256 amount);

    error NotApprovedPlatform();
    error NoArbiter();
    error InvalidParties();
    error InvalidAmount();
    error InvalidWindow();
    error InvalidDelivery();
    error StatementTooLong();
    error UnknownEscrow();
    error WrongState(State current);
    error NotBuyer();
    error NotSeller();
    error NotParty();
    error NotArbiter();
    error WrongFundingAmount();
    error DeadlineNotReached();
    error DeadlinePassed();
    error AwaitingResponse();
    error AlreadyAnswered();
    error InvalidWinner();
    error NothingToWithdraw();

    constructor(address reputationRegistry, uint256 minimumAmount, uint64 answerWindow, uint64 rulingWindow) {
        if (reputationRegistry == address(0)) revert InvalidParties();
        if (minimumAmount == 0) revert InvalidAmount();
        _checkWindow(answerWindow);
        _checkWindow(rulingWindow);
        reputation = IReputation(reputationRegistry);
        minAmount = minimumAmount;
        responseWindow = answerWindow;
        resolutionWindow = rulingWindow;
    }

    // ---------------------------------------------------------------------
    // Opening: nothing binds anyone until the seller accepts and the buyer pays
    // ---------------------------------------------------------------------

    /// @inheritdoc IEscrow
    function createEscrow(
        address buyer,
        address seller,
        uint256 amount,
        bytes32 termsHash,
        uint64 deliveryWindow,
        uint64 releaseWindow
    ) external returns (uint256 escrowId) {
        if (!reputation.isPlatform(msg.sender)) revert NotApprovedPlatform();
        address arbiter = reputation.arbiterOf(msg.sender);
        if (arbiter == address(0)) revert NoArbiter();
        if (buyer == address(0) || seller == address(0) || buyer == seller) revert InvalidParties();
        // Nobody can be a party to a deal they opened or would judge.
        if (buyer == msg.sender || seller == msg.sender) revert InvalidParties();
        if (buyer == arbiter || seller == arbiter) revert InvalidParties();
        if (amount < minAmount) revert InvalidAmount();
        _checkWindow(deliveryWindow);
        _checkWindow(releaseWindow);

        escrowId = nextEscrowId++;
        Deal storage deal = _deals[escrowId];
        deal.platform = msg.sender;
        deal.buyer = buyer;
        deal.seller = seller;
        deal.arbiter = arbiter;
        deal.amount = amount;
        deal.termsHash = termsHash;
        deal.deliveryWindow = deliveryWindow;
        deal.releaseWindow = releaseWindow;
        deal.deadline = uint64(block.timestamp) + OFFER_WINDOW;

        emit EscrowCreated(escrowId, buyer, seller, msg.sender, arbiter, amount, termsHash);
    }

    /// @notice The seller agrees to the terms and to the named arbiter. Without this the buyer
    ///         cannot fund and nobody's reputation can change.
    function acceptDeal(uint256 escrowId) external {
        Deal storage deal = _load(escrowId, State.Created);
        if (msg.sender != deal.seller) revert NotSeller();
        _checkOpen(deal);

        deal.state = State.Accepted;
        emit DealAccepted(escrowId);
    }

    /// @notice Buyer deposits the agreed amount. The delivery clock starts now.
    function fundEscrow(uint256 escrowId) external payable {
        Deal storage deal = _load(escrowId, State.Accepted);
        if (msg.sender != deal.buyer) revert NotBuyer();
        if (msg.value != deal.amount) revert WrongFundingAmount();
        _checkOpen(deal);

        deal.state = State.Funded;
        deal.deadline = uint64(block.timestamp) + deal.deliveryWindow;
        emit EscrowFunded(escrowId, deal.deadline);
    }

    /// @notice Close a deal that has not been funded. The buyer, seller and platform can do this
    ///         at any time, and anyone can once the offer has expired.
    function cancel(uint256 escrowId) external {
        Deal storage deal = _load(escrowId);
        if (deal.state != State.Created && deal.state != State.Accepted) revert WrongState(deal.state);
        bool involved = msg.sender == deal.buyer || msg.sender == deal.seller || msg.sender == deal.platform;
        if (!involved && block.timestamp <= deal.deadline) revert NotParty();

        deal.state = State.Cancelled;
        emit EscrowCancelled(escrowId);
    }

    // ---------------------------------------------------------------------
    // Delivering and settling
    // ---------------------------------------------------------------------

    /// @notice Seller states that the delivery is done. The buyer's checking time starts now.
    /// @param deliveryHash hash of what was delivered: a file, a result, or a delivery note.
    function markDelivered(uint256 escrowId, bytes32 deliveryHash) external {
        Deal storage deal = _load(escrowId, State.Funded);
        if (msg.sender != deal.seller) revert NotSeller();
        if (deliveryHash == bytes32(0)) revert InvalidDelivery();
        _checkOpen(deal);

        deal.state = State.Delivered;
        deal.deliveryHash = deliveryHash;
        deal.deadline = uint64(block.timestamp) + deal.releaseWindow;
        emit DeliveryMarked(escrowId, deliveryHash, deal.deadline);
    }

    /// @notice Buyer pays the seller. Allowed at any point while the contract holds the funds,
    ///         including during a dispute, so a buyer can always change their mind.
    function release(uint256 escrowId) external nonReentrant {
        Deal storage deal = _loadHolding(escrowId);
        if (msg.sender != deal.buyer) revert NotBuyer();

        deal.state = State.Completed;
        emit EscrowReleased(escrowId);
        _complete(escrowId, deal);
    }

    /// @notice Seller gives the money back. Allowed at any point while the contract holds the
    ///         funds. This is also how both sides agree to stop. No reputation changes.
    function refund(uint256 escrowId) external nonReentrant {
        Deal storage deal = _loadHolding(escrowId);
        if (msg.sender != deal.seller) revert NotSeller();

        deal.state = State.Refunded;
        emit EscrowRefunded(escrowId);
        _payout(deal.buyer, deal.amount);
    }

    /// @notice Buyer takes a full refund when the seller did not deliver in time. The seller
    ///         accepted the deal and its deadline, so this counts against their record.
    function reclaimUndelivered(uint256 escrowId) external nonReentrant {
        Deal storage deal = _load(escrowId, State.Funded);
        if (msg.sender != deal.buyer) revert NotBuyer();
        _checkEnded(deal);

        deal.state = State.Refunded;
        emit EscrowReclaimed(escrowId);
        _record(escrowId, deal, deal.seller, deal.buyer, IReputation.Outcome.Defaulted);
        _payout(deal.buyer, deal.amount);
    }

    /// @notice Seller collects if the buyer neither released nor disputed the delivery in time.
    function claimAfterDeadline(uint256 escrowId) external nonReentrant {
        Deal storage deal = _load(escrowId, State.Delivered);
        if (msg.sender != deal.seller) revert NotSeller();
        _checkEnded(deal);

        deal.state = State.Completed;
        emit EscrowClaimedAfterDeadline(escrowId);
        _complete(escrowId, deal);
    }

    // ---------------------------------------------------------------------
    // Disputes
    // ---------------------------------------------------------------------

    /// @notice Buyer contests a delivery before the release deadline. This stops the seller from
    ///         collecting until the arbiter has heard both sides.
    function raiseDispute(uint256 escrowId, string calldata reason) external {
        Deal storage deal = _load(escrowId, State.Delivered);
        if (msg.sender != deal.buyer) revert NotBuyer();
        if (bytes(reason).length > MAX_STATEMENT_LENGTH) revert StatementTooLong();
        _checkOpen(deal);

        deal.state = State.Disputed;
        deal.responseDeadline = uint64(block.timestamp) + responseWindow;
        deal.deadline = deal.responseDeadline + resolutionWindow;
        emit DisputeRaised(escrowId, deal.arbiter, reason);
    }

    /// @notice Seller gives their side, once. The arbiter can rule as soon as they have.
    function answerDispute(uint256 escrowId, string calldata statement) external {
        Deal storage deal = _load(escrowId, State.Disputed);
        if (msg.sender != deal.seller) revert NotSeller();
        if (deal.responded) revert AlreadyAnswered();
        if (bytes(statement).length > MAX_STATEMENT_LENGTH) revert StatementTooLong();

        deal.responded = true;
        emit DisputeAnswered(escrowId, statement);
    }

    /// @inheritdoc IEscrow
    function resolveDispute(uint256 escrowId, address winner) external nonReentrant {
        Deal storage deal = _load(escrowId, State.Disputed);
        if (msg.sender != deal.arbiter) revert NotArbiter();
        if (winner != deal.buyer && winner != deal.seller) revert InvalidWinner();
        if (!deal.responded && block.timestamp <= deal.responseDeadline) revert AwaitingResponse();

        address loser = winner == deal.buyer ? deal.seller : deal.buyer;
        deal.state = State.Resolved;
        emit DisputeResolved(escrowId, winner);

        _record(escrowId, deal, winner, loser, IReputation.Outcome.DisputeWon);
        _record(escrowId, deal, loser, winner, IReputation.Outcome.DisputeLost);
        _payout(winner, deal.amount);
    }

    /// @notice If the arbiter never rules, either side can split the funds evenly once the
    ///         arbiter's time has passed. No reputation changes.
    function claimExpiredDispute(uint256 escrowId) external nonReentrant {
        Deal storage deal = _load(escrowId, State.Disputed);
        if (msg.sender != deal.buyer && msg.sender != deal.seller) revert NotParty();
        _checkEnded(deal);

        deal.state = State.Resolved;
        emit DisputeExpired(escrowId);

        uint256 sellerShare = deal.amount / 2;
        _payout(deal.seller, sellerShare);
        _payout(deal.buyer, deal.amount - sellerShare);
    }

    // ---------------------------------------------------------------------
    // Withdrawals for payouts that could not be pushed
    // ---------------------------------------------------------------------

    function withdraw() external nonReentrant {
        uint256 amount = pendingWithdrawals[msg.sender];
        if (amount == 0) revert NothingToWithdraw();

        pendingWithdrawals[msg.sender] = 0;
        emit Withdrawn(msg.sender, amount);
        Address.sendValue(payable(msg.sender), amount);
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    /// @inheritdoc IEscrow
    function getDeal(uint256 escrowId) external view returns (Deal memory) {
        return _load(escrowId);
    }

    // ---------------------------------------------------------------------
    // Internal
    // ---------------------------------------------------------------------

    function _load(uint256 escrowId) private view returns (Deal storage deal) {
        deal = _deals[escrowId];
        if (deal.buyer == address(0)) revert UnknownEscrow();
    }

    function _load(uint256 escrowId, State expected) private view returns (Deal storage deal) {
        deal = _load(escrowId);
        if (deal.state != expected) revert WrongState(deal.state);
    }

    /// @dev Loads a deal whose money is in the contract.
    function _loadHolding(uint256 escrowId) private view returns (Deal storage deal) {
        deal = _load(escrowId);
        if (deal.state != State.Funded && deal.state != State.Delivered && deal.state != State.Disputed) {
            revert WrongState(deal.state);
        }
    }

    function _checkOpen(Deal storage deal) private view {
        if (block.timestamp > deal.deadline) revert DeadlinePassed();
    }

    function _checkEnded(Deal storage deal) private view {
        if (block.timestamp <= deal.deadline) revert DeadlineNotReached();
    }

    function _checkWindow(uint64 window) private pure {
        if (window < MIN_WINDOW || window > MAX_WINDOW) revert InvalidWindow();
    }

    function _complete(uint256 escrowId, Deal storage deal) private {
        _record(escrowId, deal, deal.buyer, deal.seller, IReputation.Outcome.Completed);
        _record(escrowId, deal, deal.seller, deal.buyer, IReputation.Outcome.Completed);
        _payout(deal.seller, deal.amount);
    }

    /// @dev A failure in the registry (for example a platform removed mid-deal) must never lock
    ///      user funds, so the deal settles anyway and the skipped record is logged.
    function _record(
        uint256 escrowId,
        Deal storage deal,
        address user,
        address counterparty,
        IReputation.Outcome outcome
    ) private {
        try
            reputation.recordOutcome(user, counterparty, deal.platform, outcome, deal.amount, deal.termsHash)
        {} catch {
            emit ReputationSkipped(escrowId, user);
        }
    }

    /// @dev Pushes ETH without copying return data. If the recipient rejects the transfer,
    ///      the amount is credited for later withdrawal so a hostile contract cannot block
    ///      a deal from settling.
    function _payout(address to, uint256 amount) private {
        if (amount == 0) return;
        bool ok;
        assembly {
            ok := call(gas(), to, amount, 0, 0, 0, 0)
        }
        if (!ok) {
            pendingWithdrawals[to] += amount;
            emit PayoutDeferred(to, amount);
        }
    }
}
