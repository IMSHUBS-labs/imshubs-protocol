// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import {KlerosCore} from "@kleros/kleros-v2-contracts/arbitration/KlerosCore.sol";
import {SortitionModule} from "@kleros/kleros-v2-contracts/arbitration/SortitionModule.sol";
import {DisputeKitClassic} from "@kleros/kleros-v2-contracts/arbitration/dispute-kits/DisputeKitClassic.sol";
import {DisputeTemplateRegistry} from "@kleros/kleros-v2-contracts/arbitration/DisputeTemplateRegistry.sol";
import {EvidenceModule} from "@kleros/kleros-v2-contracts/arbitration/evidence/EvidenceModule.sol";
import {IncrementalNG} from "@kleros/kleros-v2-contracts/rng/IncrementalNG.sol";
import {PinakionV2} from "@kleros/kleros-v2-contracts/token/PinakionV2.sol";
import {UUPSProxy} from "@kleros/kleros-v2-contracts/proxy/UUPSProxy.sol";
