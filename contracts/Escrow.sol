// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Address} from "@openzeppelin/contracts/utils/Address.sol";
import {IEscrow} from "./interfaces/IEscrow.sol";
import {IReputation} from "./interfaces/IReputation.sol";

/// @title Escrow
/// @notice Non-custodial escrow for deals opened by approved platforms. Funds are held by
///         the contract, never by the platform. Every settled deal feeds the shared
///         Reputation registry, so trust earned here travels to other platforms.
///
///         Flow:
///           platform createEscrow -> buyer fundEscrow -> buyer release
///         Alternatives:
///           - buyer never releases: seller claims after the release deadline
///           - either side raises a dispute: the platform resolves it
///           - the platform never resolves: funds split after the resolution window
contract Escrow is IEscrow, ReentrancyGuard {
    // Reputation deltas applied when a deal settles.
    int256 public constant COMPLETED_DELTA = 10;
    int256 public constant DISPUTE_WIN_DELTA = 5;
    int256 public constant DISPUTE_LOSS_DELTA = -20;

    uint64 public constant MIN_RELEASE_WINDOW = 1 hours;

    IReputation public immutable reputation;
    /// @notice How long a platform has to resolve a dispute before funds are split.
    uint64 public immutable resolutionWindow;

    uint256 public nextEscrowId = 1;
    mapping(uint256 => Deal) private _deals;

    /// @notice Payouts that could not be pushed (for example a recipient that rejects ETH).
    mapping(address => uint256) public pendingWithdrawals;

    event EscrowCreated(
        uint256 indexed escrowId,
        address indexed platform,
        address indexed buyer,
        address seller,
        uint256 amount,
        bytes32 termsHash
    );
    event EscrowFunded(uint256 indexed escrowId, uint64 releaseDeadline);
    event EscrowReleased(uint256 indexed escrowId);
    event EscrowClaimedAfterDeadline(uint256 indexed escrowId);
    event DisputeRaised(uint256 indexed escrowId, address indexed raisedBy, string reason);
    event DisputeResolved(uint256 indexed escrowId, address indexed winner);
    event DisputeExpired(uint256 indexed escrowId);
    event EscrowCancelled(uint256 indexed escrowId);
    event PayoutDeferred(address indexed to, uint256 amount);
    event Withdrawn(address indexed to, uint256 amount);

    error NotApprovedPlatform();
    error InvalidParties();
    error InvalidAmount();
    error InvalidWindow();
    error UnknownEscrow();
    error WrongState(State current);
    error NotBuyer();
    error NotSeller();
    error NotParty();
    error NotDealPlatform();
    error WrongFundingAmount();
    error DeadlineNotReached();
    error DeadlinePassed();
    error InvalidWinner();
    error NothingToWithdraw();

    constructor(address reputationRegistry, uint64 disputeResolutionWindow) {
        if (reputationRegistry == address(0)) revert InvalidParties();
        if (disputeResolutionWindow < MIN_RELEASE_WINDOW) revert InvalidWindow();
        reputation = IReputation(reputationRegistry);
        resolutionWindow = disputeResolutionWindow;
    }

    // ---------------------------------------------------------------------
    // Opening and funding
    // ---------------------------------------------------------------------

    /// @inheritdoc IEscrow
    function createEscrow(
        address buyer,
        address seller,
        uint256 amount,
        bytes32 termsHash,
        uint64 releaseWindow
    ) external returns (uint256 escrowId) {
        if (!reputation.isPlatform(msg.sender)) revert NotApprovedPlatform();
        if (buyer == address(0) || seller == address(0) || buyer == seller) revert InvalidParties();
        if (amount == 0) revert InvalidAmount();
        if (releaseWindow < MIN_RELEASE_WINDOW) revert InvalidWindow();

        escrowId = nextEscrowId++;
        _deals[escrowId] = Deal({
            platform: msg.sender,
            buyer: buyer,
            seller: seller,
            amount: amount,
            termsHash: termsHash,
            releaseWindow: releaseWindow,
            releaseDeadline: 0,
            disputeDeadline: 0,
            state: State.Created
        });

        emit EscrowCreated(escrowId, msg.sender, buyer, seller, amount, termsHash);
    }

    /// @notice Buyer deposits the agreed amount. The release clock starts now.
    function fundEscrow(uint256 escrowId) external payable {
        Deal storage deal = _load(escrowId);
        if (deal.state != State.Created) revert WrongState(deal.state);
        if (msg.sender != deal.buyer) revert NotBuyer();
        if (msg.value != deal.amount) revert WrongFundingAmount();

        deal.state = State.Funded;
        deal.releaseDeadline = uint64(block.timestamp) + deal.releaseWindow;

        emit EscrowFunded(escrowId, deal.releaseDeadline);
    }

    /// @notice Cancel a deal that has not been funded yet.
    function cancel(uint256 escrowId) external {
        Deal storage deal = _load(escrowId);
        if (deal.state != State.Created) revert WrongState(deal.state);
        if (msg.sender != deal.buyer && msg.sender != deal.platform) revert NotParty();

        deal.state = State.Cancelled;
        emit EscrowCancelled(escrowId);
    }

    // ---------------------------------------------------------------------
    // Settling
    // ---------------------------------------------------------------------

    /// @notice Buyer is satisfied and releases the funds to the seller.
    function release(uint256 escrowId) external nonReentrant {
        Deal storage deal = _load(escrowId);
        if (deal.state != State.Funded) revert WrongState(deal.state);
        if (msg.sender != deal.buyer) revert NotBuyer();

        deal.state = State.Completed;
        emit EscrowReleased(escrowId);

        _recordCompleted(deal);
        _payout(deal.seller, deal.amount);
    }

    /// @notice Seller collects the funds if the buyer neither released nor disputed in time.
    function claimAfterDeadline(uint256 escrowId) external nonReentrant {
        Deal storage deal = _load(escrowId);
        if (deal.state != State.Funded) revert WrongState(deal.state);
        if (msg.sender != deal.seller) revert NotSeller();
        if (block.timestamp <= deal.releaseDeadline) revert DeadlineNotReached();

        deal.state = State.Completed;
        emit EscrowClaimedAfterDeadline(escrowId);

        _recordCompleted(deal);
        _payout(deal.seller, deal.amount);
    }

    // ---------------------------------------------------------------------
    // Disputes
    // ---------------------------------------------------------------------

    /// @notice Either party can open a dispute. The buyer must do so before the release
    ///         deadline; the seller can do so at any point while the deal is funded.
    function raiseDispute(uint256 escrowId, string calldata reason) external {
        Deal storage deal = _load(escrowId);
        if (deal.state != State.Funded) revert WrongState(deal.state);
        if (msg.sender != deal.buyer && msg.sender != deal.seller) revert NotParty();
        if (msg.sender == deal.buyer && block.timestamp > deal.releaseDeadline) revert DeadlinePassed();

        deal.state = State.Disputed;
        deal.disputeDeadline = uint64(block.timestamp) + resolutionWindow;

        emit DisputeRaised(escrowId, msg.sender, reason);
    }

    /// @inheritdoc IEscrow
    function resolveDispute(uint256 escrowId, address winner) external nonReentrant {
        Deal storage deal = _load(escrowId);
        if (deal.state != State.Disputed) revert WrongState(deal.state);
        if (msg.sender != deal.platform) revert NotDealPlatform();
        if (winner != deal.buyer && winner != deal.seller) revert InvalidWinner();

        address loser = winner == deal.buyer ? deal.seller : deal.buyer;

        deal.state = State.Resolved;
        emit DisputeResolved(escrowId, winner);

        _record(winner, deal, DISPUTE_WIN_DELTA);
        _record(loser, deal, DISPUTE_LOSS_DELTA);
        _payout(winner, deal.amount);
    }

    /// @notice If the platform never resolves a dispute, either party can trigger an even
    ///         split once the resolution window has passed. No reputation changes.
    function claimExpiredDispute(uint256 escrowId) external nonReentrant {
        Deal storage deal = _load(escrowId);
        if (deal.state != State.Disputed) revert WrongState(deal.state);
        if (msg.sender != deal.buyer && msg.sender != deal.seller) revert NotParty();
        if (block.timestamp <= deal.disputeDeadline) revert DeadlineNotReached();

        deal.state = State.Resolved;
        emit DisputeExpired(escrowId);

        uint256 sellerShare = deal.amount / 2;
        uint256 buyerShare = deal.amount - sellerShare;
        _payout(deal.seller, sellerShare);
        _payout(deal.buyer, buyerShare);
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

    function _recordCompleted(Deal storage deal) private {
        _record(deal.buyer, deal, COMPLETED_DELTA);
        _record(deal.seller, deal, COMPLETED_DELTA);
    }

    /// @dev A failure in the registry (for example a platform removed mid-deal) must never
    ///      lock user funds, so it is swallowed.
    function _record(address user, Deal storage deal, int256 delta) private {
        try reputation.recordOutcome(user, deal.platform, delta, deal.termsHash) {} catch {}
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
