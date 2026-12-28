// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Address} from "@openzeppelin/contracts/utils/Address.sol";
import {IEscrow} from "../interfaces/IEscrow.sol";
import {IKlerosArbitrable, IKlerosCourt, IKlerosEvidence, IKlerosTemplates} from "./IKleros.sol";

/// @title KlerosArbiter
/// @notice Lets a Kleros jury be the arbiter of Imshubs deals. A platform names this contract as
///         its arbiter, and Escrow needs no change.
///
///           buyer disputes -> seller answers (or runs out of time)
///           -> either side pays the court fee and sends the evidence with openCase -> jurors vote
///           -> the court calls rule -> Escrow pays the winner
///
///         The jury can also decline to decide. Then nothing is ruled, and Escrow splits the money
///         evenly once the arbiter's time has passed, as it does for any arbiter who stays silent.
///
///         The contract has no owner, holds no deal money, and can only pass on the court's ruling.
contract KlerosArbiter is IKlerosArbitrable {
    uint256 public constant REFUND_BUYER = 1;
    uint256 public constant PAY_SELLER = 2;
    uint256 private constant CHOICES = 2;

    IEscrow public immutable escrow;
    IKlerosCourt public immutable court;
    IKlerosEvidence public immutable evidenceModule;
    /// @notice The question and answers jurors see, stored in Kleros's template registry.
    uint256 public immutable templateId;
    /// @notice Which Kleros court hears the cases, and with how many jurors.
    bytes public courtSettings;

    struct Case {
        uint256 disputeId;
        address openedBy;
        bool ruled;
        uint8 ruling; // 0 no decision, 1 refund the buyer, 2 pay the seller
    }

    mapping(uint256 escrowId => Case) private _cases;
    mapping(uint256 disputeId => uint256 escrowId) public escrowOf;

    event CaseOpened(uint256 indexed escrowId, uint256 indexed disputeId, address indexed openedBy, uint256 fee);
    /// @param applied False when there was nothing left to rule on, or the jury did not decide.
    event CaseRuled(uint256 indexed escrowId, uint256 indexed disputeId, uint256 ruling, bool applied);

    error InvalidAddress();
    error NotThisArbiter();
    error NotDisputed();
    error NotParty();
    error AwaitingAnswer();
    error ArbiterTimeOver();
    error CaseAlreadyOpen();
    error FeeTooLow(uint256 needed);
    error NotCourt();
    error UnknownCase();
    error AlreadyRuled();
    error InvalidRuling();
    error RulingNotCarriedOut();

    constructor(
        IEscrow escrow_,
        IKlerosCourt court_,
        bytes memory courtSettings_,
        IKlerosEvidence evidenceModule_,
        IKlerosTemplates templates,
        string memory template
    ) {
        if (address(escrow_) == address(0) || address(court_) == address(0) || address(evidenceModule_) == address(0)) {
            revert InvalidAddress();
        }
        escrow = escrow_;
        court = court_;
        evidenceModule = evidenceModule_;
        courtSettings = courtSettings_;
        templateId = templates.setDisputeTemplate("Imshubs", template, "");
    }

    /// @notice Sends a disputed deal to the jury. The buyer or the seller pays the court fee, which
    ///         is not returned, whoever wins. Anything paid above the fee comes back.
    /// @param evidence The terms, statements and proof, sent in the same transaction so they can never
    ///        miss the court's evidence period. Kleros shows this contract as the sender, but the
    ///        words are those of the side that opened the case (see CaseOpened). Empty sends nothing.
    /// @dev Waits for the seller's answer, or for their time to answer to end, because Escrow
    ///      accepts no ruling before that.
    function openCase(uint256 escrowId, string calldata evidence) external payable returns (uint256 disputeId) {
        IEscrow.Deal memory deal = escrow.getDeal(escrowId);
        if (deal.arbiter != address(this)) revert NotThisArbiter();
        if (deal.state != IEscrow.State.Disputed) revert NotDisputed();
        if (msg.sender != deal.buyer && msg.sender != deal.seller) revert NotParty();
        if (!deal.responded && block.timestamp <= deal.responseDeadline) revert AwaitingAnswer();
        if (block.timestamp > deal.deadline) revert ArbiterTimeOver();
        if (_cases[escrowId].openedBy != address(0)) revert CaseAlreadyOpen();

        uint256 fee = courtFee();
        if (msg.value < fee) revert FeeTooLow(fee);

        _cases[escrowId].openedBy = msg.sender; // before the external call, so a case opens once
        disputeId = court.createDispute{value: fee}(CHOICES, courtSettings);
        _cases[escrowId].disputeId = disputeId;
        escrowOf[disputeId] = escrowId;

        emit DisputeRequest(court, disputeId, templateId);
        emit CaseOpened(escrowId, disputeId, msg.sender, fee);
        if (bytes(evidence).length > 0) evidenceModule.submitEvidence(disputeId, evidence);
        if (msg.value > fee) Address.sendValue(payable(msg.sender), msg.value - fee);
    }

    /// @notice Called by the court with the jury's final decision.
    /// @dev If Escrow rejects the ruling this reverts on purpose. The court then keeps the ruling
    ///      as not executed, and anyone can try again. Catching the failure here would let
    ///      someone burn the ruling by calling with too little gas.
    function rule(uint256 disputeId, uint256 ruling) external {
        if (msg.sender != address(court)) revert NotCourt();
        uint256 escrowId = escrowOf[disputeId];
        if (escrowId == 0) revert UnknownCase();
        Case storage item = _cases[escrowId];
        if (item.ruled) revert AlreadyRuled();
        if (ruling > CHOICES) revert InvalidRuling();

        item.ruled = true;
        item.ruling = uint8(ruling);

        // The two sides may have settled while the jury was working. Then there is nothing to rule.
        IEscrow.Deal memory deal = escrow.getDeal(escrowId);
        bool applied = ruling != 0 && deal.state == IEscrow.State.Disputed;
        emit Ruling(court, disputeId, ruling);
        emit CaseRuled(escrowId, disputeId, ruling, applied);
        if (applied) escrow.resolveDispute(escrowId, ruling == REFUND_BUYER ? deal.buyer : deal.seller);
    }

    /// @notice Carries out a final ruling. Anyone can call it. Use this instead of the court's own
    ///         executeRuling: the court hides a failed ruling, so a wallet that estimates gas for it
    ///         can send too little and see a success that settled nothing. This reverts instead.
    function carryOutRuling(uint256 escrowId) external {
        Case storage item = _cases[escrowId];
        if (item.openedBy == address(0)) revert UnknownCase();
        if (item.ruled) revert AlreadyRuled();
        court.executeRuling(item.disputeId); // calls rule
        if (!item.ruled) revert RulingNotCarriedOut();
    }

    /// @notice What it costs to send a deal to the jury now.
    function courtFee() public view returns (uint256) {
        return court.arbitrationCost(courtSettings);
    }

    function getCase(uint256 escrowId) external view returns (Case memory) {
        return _cases[escrowId];
    }
}
