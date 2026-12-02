// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title IReputation
/// @notice Read and write surface of the portable reputation registry.
interface IReputation {
    /// @notice Portable score of a user across every registered platform.
    function getReputation(address user) external view returns (uint256);

    /// @notice Score a user has earned on one specific platform.
    function getPlatformReputation(address user, address platform) external view returns (uint256);

    /// @notice Number of recorded outcomes (completed deals, dispute results) for a user.
    function getOutcomeCount(address user) external view returns (uint256);

    /// @notice Whether a platform has been approved to write reputation.
    function isPlatform(address platform) external view returns (bool);

    /// @notice Record a reputation change. Callable only by an authorised reporter.
    function recordOutcome(address user, address platform, int256 delta, bytes32 contextHash) external;
}
