// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {IReputation} from "./interfaces/IReputation.sol";

/// @title Reputation
/// @notice Portable reputation registry. Records belong to the user's address, not to any
///         single platform, so a record earned on one platform is readable on every other.
///
///         A reporter says what happened, never how many points it is worth, and it can only
///         write for the platform it belongs to. The one exception is a protocol reporter, such
///         as the Escrow contract, which serves every platform and takes the platform from the
///         deal itself.
contract Reputation is IReputation, Ownable2Step {
    // What each outcome is worth.
    uint256 public constant COMPLETED_POINTS = 10;
    uint256 public constant DISPUTE_WON_POINTS = 5;
    uint256 public constant LOSS_POINTS = 20;

    /// @notice How many outcomes with the same counterparty can add points. Later ones still
    ///         count in the record, so two friendly wallets cannot raise a score for ever.
    uint256 public constant MAX_SCORED_PER_PAIR = 3;

    struct PlatformInfo {
        bool approved;
        address arbiter;
        string name;
    }

    mapping(address => PlatformInfo) private _platforms;

    /// @notice The platform a reporter writes for. Zero if it is not a platform reporter.
    mapping(address => address) public reporterPlatform;
    /// @notice Protocol contracts that report for whichever platform a deal belongs to.
    mapping(address => bool) public isProtocolReporter;

    mapping(address => uint256) private _score;
    mapping(address => mapping(address => uint256)) private _platformScore;
    mapping(address => Record) private _record;
    mapping(address => mapping(address => Record)) private _platformRecord;

    /// @notice Number of outcomes recorded for a user with one counterparty, on any platform.
    mapping(address => mapping(address => uint256)) public pairCount;
    mapping(address => mapping(address => mapping(address => bool))) private _metOnPlatform;

    /// @dev Carries a contextHash so an off-chain indexer can attach richer history later.
    event ReputationUpdated(
        address indexed user,
        address indexed platform,
        address indexed reporter,
        address counterparty,
        Outcome outcome,
        uint256 value,
        bytes32 contextHash,
        uint256 newScore
    );
    event PlatformApproved(address indexed platform, string name, address arbiter);
    event PlatformRemoved(address indexed platform);
    event PlatformReporterSet(address indexed reporter, address indexed platform);
    event ProtocolReporterSet(address indexed reporter, bool allowed);

    error NotReporter();
    error PlatformNotApproved();
    error ZeroAddress();
    error InvalidArbiter();
    error InvalidParties();
    error CannotRenounce();

    constructor(address initialOwner) Ownable(initialOwner) {}

    // ---------------------------------------------------------------------
    // Administration
    // ---------------------------------------------------------------------

    /// @notice Approve a platform, or change its name or arbiter.
    /// @param arbiter who rules on the platform's disputed deals. Leave it zero for a platform
    ///        that only reports and does not use the escrow. It cannot be the platform itself,
    ///        so a stolen platform key cannot settle disputes.
    function approvePlatform(address platform, string calldata name, address arbiter) external onlyOwner {
        if (platform == address(0)) revert ZeroAddress();
        if (arbiter == platform) revert InvalidArbiter();
        _platforms[platform] = PlatformInfo({approved: true, arbiter: arbiter, name: name});
        emit PlatformApproved(platform, name, arbiter);
    }

    /// @notice Stop a platform from opening deals or being reported for. Deals already open
    ///         still settle, and keep the arbiter they started with.
    function removePlatform(address platform) external onlyOwner {
        delete _platforms[platform];
        emit PlatformRemoved(platform);
    }

    /// @notice Let a reporter write for one platform. Pass a zero platform to remove it.
    function setPlatformReporter(address reporter, address platform) external onlyOwner {
        if (reporter == address(0)) revert ZeroAddress();
        if (platform != address(0) && !_platforms[platform].approved) revert PlatformNotApproved();
        reporterPlatform[reporter] = platform;
        emit PlatformReporterSet(reporter, platform);
    }

    /// @notice Allow a protocol contract, such as the Escrow, to report for every platform.
    ///         Only for audited contracts that take the platform from the deal itself.
    function setProtocolReporter(address reporter, bool allowed) external onlyOwner {
        if (reporter == address(0)) revert ZeroAddress();
        isProtocolReporter[reporter] = allowed;
        emit ProtocolReporterSet(reporter, allowed);
    }

    /// @notice Ownership can be handed over in two steps but never thrown away, because
    ///         without an owner no platform or reporter could ever be added or removed.
    function renounceOwnership() public view override onlyOwner {
        revert CannotRenounce();
    }

    // ---------------------------------------------------------------------
    // Writing reputation
    // ---------------------------------------------------------------------

    /// @inheritdoc IReputation
    function recordOutcome(
        address user,
        address counterparty,
        address platform,
        Outcome outcome,
        uint256 value,
        bytes32 contextHash
    ) external {
        if (!isProtocolReporter[msg.sender]) {
            address own = reporterPlatform[msg.sender];
            if (own == address(0) || own != platform) revert NotReporter();
        }
        if (!_platforms[platform].approved) revert PlatformNotApproved();
        if (user == address(0) || user == counterparty) revert InvalidParties();

        bool scored = true;
        bool newCounterparty;
        bool newOnPlatform;
        if (counterparty != address(0)) {
            uint256 before = pairCount[user][counterparty]++;
            scored = before < MAX_SCORED_PER_PAIR;
            newCounterparty = before == 0;
            newOnPlatform = !_metOnPlatform[user][platform][counterparty];
            if (newOnPlatform) _metOnPlatform[user][platform][counterparty] = true;
        }

        _count(_record[user], outcome, value, newCounterparty);
        _count(_platformRecord[user][platform], outcome, value, newOnPlatform);

        uint256 newScore = _apply(_score[user], outcome, scored);
        _score[user] = newScore;
        _platformScore[user][platform] = _apply(_platformScore[user][platform], outcome, scored);

        emit ReputationUpdated(user, platform, msg.sender, counterparty, outcome, value, contextHash, newScore);
    }

    // ---------------------------------------------------------------------
    // Reading reputation
    // ---------------------------------------------------------------------

    /// @inheritdoc IReputation
    function getReputation(address user) external view returns (uint256) {
        return _score[user];
    }

    /// @inheritdoc IReputation
    function getPlatformReputation(address user, address platform) external view returns (uint256) {
        return _platformScore[user][platform];
    }

    /// @inheritdoc IReputation
    function getRecord(address user) external view returns (Record memory) {
        return _record[user];
    }

    /// @inheritdoc IReputation
    function getPlatformRecord(address user, address platform) external view returns (Record memory) {
        return _platformRecord[user][platform];
    }

    /// @inheritdoc IReputation
    function getOutcomeCount(address user) external view returns (uint256) {
        Record storage r = _record[user];
        return uint256(r.completed) + r.disputesWon + r.disputesLost + r.defaulted;
    }

    /// @inheritdoc IReputation
    function isPlatform(address platform) external view returns (bool) {
        return _platforms[platform].approved;
    }

    /// @inheritdoc IReputation
    function arbiterOf(address platform) external view returns (address) {
        return _platforms[platform].arbiter;
    }

    function platformName(address platform) external view returns (string memory) {
        return _platforms[platform].name;
    }

    // ---------------------------------------------------------------------
    // Internal
    // ---------------------------------------------------------------------

    function _count(Record storage r, Outcome outcome, uint256 value, bool newCounterparty) private {
        if (outcome == Outcome.Completed) {
            r.completed++;
            uint256 room = type(uint96).max - r.value;
            r.value += uint96(value < room ? value : room);
        } else if (outcome == Outcome.DisputeWon) {
            r.disputesWon++;
        } else if (outcome == Outcome.DisputeLost) {
            r.disputesLost++;
        } else {
            r.defaulted++;
        }
        if (newCounterparty) r.counterparties++;
    }

    /// @dev Scores never go below zero. The record keeps the loss even when the score cannot.
    function _apply(uint256 current, Outcome outcome, bool scored) private pure returns (uint256) {
        if (outcome == Outcome.DisputeLost || outcome == Outcome.Defaulted) {
            return current > LOSS_POINTS ? current - LOSS_POINTS : 0;
        }
        if (!scored) return current;
        return current + (outcome == Outcome.Completed ? COMPLETED_POINTS : DISPUTE_WON_POINTS);
    }
}
