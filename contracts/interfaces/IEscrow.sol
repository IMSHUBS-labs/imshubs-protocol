// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title IEscrow
/// @notice What a platform needs to open deals through the escrow and follow them.
interface IEscrow {
    enum State {
        Created, // opened by the platform, waiting for the seller
        Accepted, // the seller agreed, waiting for the buyer's money
        Funded, // money held by the contract, waiting for delivery
        Delivered, // the seller says it is delivered, the buyer is checking
        Disputed, // the buyer disagrees, waiting for the arbiter
        Completed, // the seller was paid
        Refunded, // the buyer was paid back without a ruling
        Resolved, // the arbiter ruled, or an unanswered dispute was split
        Cancelled // closed before any money moved
    }

    struct Deal {
        address platform;
        address buyer;
        address seller;
        address arbiter; // fixed when the deal opens, so both sides know who would rule
        uint256 amount;
        bytes32 termsHash;
        bytes32 deliveryHash;
        uint64 deliveryWindow; // seconds the seller has to deliver, from funding
        uint64 releaseWindow; // seconds the buyer has to check, from delivery
        uint64 deadline; // what it means depends on the state, see Escrow
        uint64 responseDeadline; // until then the arbiter waits for the seller's side
        bool responded;
        State state;
    }

    /// @notice Open a deal between a buyer and a seller. Callable only by an approved platform.
    function createEscrow(
        address buyer,
        address seller,
        uint256 amount,
        bytes32 termsHash,
        uint64 deliveryWindow,
        uint64 releaseWindow
    ) external returns (uint256 escrowId);

    /// @notice Settle a disputed deal for the buyer or the seller. Callable only by the deal's arbiter.
    function resolveDispute(uint256 escrowId, address winner) external;

    function getDeal(uint256 escrowId) external view returns (Deal memory);
}
