// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title IReputation
/// @notice Read and write surface of the portable reputation registry.
interface IReputation {
    /// @notice What happened. Reporters choose an outcome; the registry decides what it is worth.
    enum Outcome {
        Completed, // the user did what was agreed
        DisputeWon, // a dispute was ruled in the user's favour
        DisputeLost, // a dispute was ruled against the user
        Defaulted // the user committed and did not deliver
    }

    /// @notice A user's track record. Losses are never hidden by the score's zero floor.
    struct Record {
        uint32 completed;
        uint32 disputesWon;
        uint32 disputesLost;
        uint32 defaulted;
        uint32 counterparties; // different users this record was earned with
        uint96 value; // total value of completed deals, in wei. Capped, never overflows
    }

    /// @notice Portable score of a user across every platform. A summary: read the record as well.
    function getReputation(address user) external view returns (uint256);

    /// @notice Score a user has earned on one specific platform.
    function getPlatformReputation(address user, address platform) external view returns (uint256);

    /// @notice Full track record of a user across every platform.
    function getRecord(address user) external view returns (Record memory);

    /// @notice Track record of a user on one specific platform.
    function getPlatformRecord(address user, address platform) external view returns (Record memory);

    /// @notice Number of recorded outcomes of every kind for a user.
    function getOutcomeCount(address user) external view returns (uint256);

    /// @notice Whether a platform is approved.
    function isPlatform(address platform) external view returns (bool);

    /// @notice Who rules on a platform's disputed deals. Zero if the platform has not named anyone.
    function arbiterOf(address platform) external view returns (address);

    /// @notice Record an outcome. A reporter can only write for the platform it belongs to.
    /// @param user         who the outcome is about
    /// @param counterparty the other side of the deal, or zero if there is none
    /// @param platform     where it happened
    /// @param outcome      what happened
    /// @param value        value of the deal in wei, or zero if it does not apply
    /// @param contextHash  hash of the reporter's own record of the deal
    function recordOutcome(
        address user,
        address counterparty,
        address platform,
        Outcome outcome,
        uint256 value,
        bytes32 contextHash
    ) external;
}
