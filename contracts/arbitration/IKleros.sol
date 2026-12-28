// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

// The parts of the Kleros V2 interfaces the connector uses. Signatures match
// IArbitratorV2, IArbitrableV2, IDisputeTemplateRegistry and EvidenceModule in @kleros/kleros-v2-contracts.

interface IKlerosCourt {
    function createDispute(uint256 choices, bytes calldata extraData) external payable returns (uint256 disputeId);

    function executeRuling(uint256 disputeId) external;

    function arbitrationCost(bytes calldata extraData) external view returns (uint256 cost);
}

interface IKlerosTemplates {
    function setDisputeTemplate(
        string memory tag,
        string memory data,
        string memory dataMappings
    ) external returns (uint256 templateId);
}

interface IKlerosEvidence {
    function submitEvidence(uint256 disputeId, string calldata evidence) external;
}

interface IKlerosArbitrable {
    /// @dev Kleros reads these two events to show the case and its result.
    event DisputeRequest(IKlerosCourt indexed _arbitrator, uint256 indexed _arbitratorDisputeID, uint256 _templateId);
    event Ruling(IKlerosCourt indexed _arbitrator, uint256 indexed _disputeID, uint256 _ruling);

    function rule(uint256 disputeId, uint256 ruling) external;
}
