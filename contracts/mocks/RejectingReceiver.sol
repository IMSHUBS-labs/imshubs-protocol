// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @dev Test helper: a party that is a contract and refuses to receive ETH, used to check that
///      a hostile recipient cannot block a deal from settling.
contract RejectingReceiver {
    bool public accepting;

    function setAccepting(bool value) external {
        accepting = value;
    }

    receive() external payable {
        require(accepting, "rejected");
    }

    /// @dev Calls another contract as this one, passing on any ETH sent along.
    function call(address target, bytes calldata data) external payable {
        (bool ok, ) = target.call{value: msg.value}(data);
        require(ok, "call failed");
    }
}
