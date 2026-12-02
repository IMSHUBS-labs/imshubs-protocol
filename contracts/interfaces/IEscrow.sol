// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title IEscrow
/// @notice What a platform needs to open and settle deals through the escrow.
interface IEscrow {
    enum State {
        Created,
        Funded,
        Completed,
        Disputed,
        Resolved,
        Cancelled
    }

    struct Deal {
        address platform;
        address buyer;
        address seller;
        uint256 amount;
        bytes32 termsHash;
        uint64 releaseWindow;
        uint64 releaseDeadline;
        uint64 disputeDeadline;
        State state;
    }

    /// @notice Open a deal between a buyer and a seller. Callable only by an approved platform.
    function createEscrow(
        address buyer,
        address seller,
        uint256 amount,
        bytes32 termsHash,
        uint64 releaseWindow
    ) external returns (uint256 escrowId);

    /// @notice Settle a disputed deal in favour of the buyer or the seller. Callable only by the deal's platform.
    function resolveDispute(uint256 escrowId, address winner) external;

    function getDeal(uint256 escrowId) external view returns (Deal memory);
}
