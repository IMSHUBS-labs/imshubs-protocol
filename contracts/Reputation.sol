// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {IReputation} from "./interfaces/IReputation.sol";

/// @title Reputation
/// @notice Portable reputation registry. Scores belong to the user's address, not to any
///         single platform, so a score earned on one platform is readable on every other.
///
///         Only approved platforms can have reputation recorded against them, and only
///         authorised reporters (normally the Escrow contract) can write it.
contract Reputation is IReputation, Ownable2Step {
    struct PlatformInfo {
        bool approved;
        string name;
    }

    mapping(address => PlatformInfo) private _platforms;
    mapping(address => bool) public isReporter;

    mapping(address => uint256) private _score;
    mapping(address => mapping(address => uint256)) private _platformScore;
    mapping(address => uint256) private _outcomeCount;

    /// @dev Emitted with a contextHash so an off-chain indexer can attach richer history later.
    event ReputationUpdated(
        address indexed user,
        address indexed platform,
        int256 delta,
        bytes32 contextHash,
        uint256 newScore
    );
    event PlatformApproved(address indexed platform, string name);
    event PlatformRemoved(address indexed platform);
    event ReporterSet(address indexed reporter, bool allowed);

    error NotReporter();
    error PlatformNotApproved();
    error ZeroAddress();

    constructor(address initialOwner) Ownable(initialOwner) {}

    // ---------------------------------------------------------------------
    // Administration
    // ---------------------------------------------------------------------

    function approvePlatform(address platform, string calldata name) external onlyOwner {
        if (platform == address(0)) revert ZeroAddress();
        _platforms[platform] = PlatformInfo({approved: true, name: name});
        emit PlatformApproved(platform, name);
    }

    function removePlatform(address platform) external onlyOwner {
        delete _platforms[platform];
        emit PlatformRemoved(platform);
    }

    function setReporter(address reporter, bool allowed) external onlyOwner {
        if (reporter == address(0)) revert ZeroAddress();
        isReporter[reporter] = allowed;
        emit ReporterSet(reporter, allowed);
    }

    // ---------------------------------------------------------------------
    // Writing reputation
    // ---------------------------------------------------------------------

    /// @inheritdoc IReputation
    function recordOutcome(address user, address platform, int256 delta, bytes32 contextHash) external {
        if (!isReporter[msg.sender]) revert NotReporter();
        if (!_platforms[platform].approved) revert PlatformNotApproved();

        _score[user] = _apply(_score[user], delta);
        _platformScore[user][platform] = _apply(_platformScore[user][platform], delta);
        _outcomeCount[user] += 1;

        emit ReputationUpdated(user, platform, delta, contextHash, _score[user]);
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
    function getOutcomeCount(address user) external view returns (uint256) {
        return _outcomeCount[user];
    }

    /// @inheritdoc IReputation
    function isPlatform(address platform) external view returns (bool) {
        return _platforms[platform].approved;
    }

    function platformName(address platform) external view returns (string memory) {
        return _platforms[platform].name;
    }

    // ---------------------------------------------------------------------
    // Internal
    // ---------------------------------------------------------------------

    /// @dev Scores never go below zero.
    function _apply(uint256 current, int256 delta) private pure returns (uint256) {
        if (delta >= 0) {
            return current + uint256(delta);
        }
        uint256 loss = uint256(-delta);
        return loss >= current ? 0 : current - loss;
    }
}
