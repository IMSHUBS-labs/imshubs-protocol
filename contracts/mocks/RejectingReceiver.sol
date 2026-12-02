// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @dev Test helper: a party that refuses to receive ETH, used to check that a hostile
///      recipient cannot block a deal from settling.
contract RejectingReceiver {
    bool public accepting;

    function setAccepting(bool value) external {
        accepting = value;
    }

    receive() external payable {
        require(accepting, "rejected");
    }

    function withdrawFrom(address escrow) external {
        (bool ok, ) = escrow.call(abi.encodeWithSignature("withdraw()"));
        require(ok, "withdraw failed");
    }
}
