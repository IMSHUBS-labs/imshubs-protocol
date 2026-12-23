import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";

// Kleros's contracts are larger than the normal size limit unless built with their own settings,
// so the local chain allows it. Nothing here is deployed.
const config: HardhatUserConfig = {
  solidity: { version: "0.8.24", settings: { optimizer: { enabled: true, runs: 100 }, viaIR: true, evmVersion: "cancun" } },
  networks: { hardhat: { allowUnlimitedContractSize: true } },
};
export default config;
