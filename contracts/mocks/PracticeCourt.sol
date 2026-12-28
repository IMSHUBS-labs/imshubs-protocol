// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IKlerosArbitrable, IKlerosCourt, IKlerosEvidence, IKlerosTemplates} from "../arbitration/IKleros.sol";

/// @dev A stand-in for the Kleros court where the owner gives the rulings. It follows the rules of
///      KlerosCore that matter to a connector: the fee is checked, disputes are numbered from 0, a
///      ruling can change on appeal until it is final, anyone can execute a final ruling, and a
///      failed execution can be tried again. For tests and practice only.
contract PracticeCourt is IKlerosCourt, IKlerosEvidence, IKlerosTemplates {
    struct Dispute {
        IKlerosArbitrable arbitrable;
        uint256 choices;
        uint256 ruling;
        bool isFinal;
        bool executed;
    }

    address public immutable owner = msg.sender;
    uint256 public fee;
    Dispute[] public disputes;
    string[] public templates;

    event DisputeCreation(uint256 indexed disputeId, IKlerosArbitrable indexed arbitrable);
    event Evidence(uint256 indexed disputeId, address indexed party, string evidence);
    event Voted(uint256 indexed disputeId, uint256 ruling);

    error OwnerOnly();
    error ArbitrationFeesNotEnough();
    error NotExecutionPeriod();
    error RulingAlreadyFinal();

    modifier onlyOwner() {
        if (msg.sender != owner) revert OwnerOnly();
        _;
    }

    constructor(uint256 fee_) {
        fee = fee_;
    }

    function setFee(uint256 fee_) external onlyOwner {
        fee = fee_;
    }

    function setDisputeTemplate(string memory, string memory data, string memory) external returns (uint256) {
        templates.push(data);
        return templates.length - 1;
    }

    function submitEvidence(uint256 disputeId, string calldata evidence) external {
        emit Evidence(disputeId, msg.sender, evidence);
    }

    function arbitrationCost(bytes calldata) public view returns (uint256) {
        return fee;
    }

    function createDispute(uint256 choices, bytes calldata extraData) external payable returns (uint256 disputeId) {
        if (msg.value < arbitrationCost(extraData)) revert ArbitrationFeesNotEnough();
        disputeId = disputes.length;
        disputes.push(Dispute(IKlerosArbitrable(msg.sender), choices, 0, false, false));
        emit DisputeCreation(disputeId, IKlerosArbitrable(msg.sender));
    }

    /// @notice The jury's vote. Calling it again is an appeal round that replaces the first result.
    function vote(uint256 disputeId, uint256 ruling) external onlyOwner {
        if (disputes[disputeId].isFinal) revert RulingAlreadyFinal();
        disputes[disputeId].ruling = ruling;
        emit Voted(disputeId, ruling);
    }

    function closeAppeals(uint256 disputeId) external onlyOwner {
        disputes[disputeId].isFinal = true;
    }

    /// @notice Same behaviour as KlerosCore.executeRuling: open to anyone, and safe to repeat.
    function executeRuling(uint256 disputeId) external {
        Dispute storage dispute = disputes[disputeId];
        if (!dispute.isFinal) revert NotExecutionPeriod();
        if (dispute.executed) return;
        try dispute.arbitrable.rule(disputeId, dispute.ruling) {
            dispute.executed = true;
        } catch {}
    }
}
