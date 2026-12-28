import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";
import jury from "../../deployments/jury.json";
import parameters from "../../deployments/parameters.json";
import { canonicalDelivery, canonicalTerms } from "../../app/policy.js";
import { DAY } from "../../app/rules.js";

// Helpers shared by the scripts and tests, so the protocol is always set up the same way.

export const ENS_PARENT = process.env.ENS_NAME || "imshubs.eth";
export const isLive = () => network.name !== "hardhat" && network.name !== "localhost";
export const deploymentFile = (name: string) => path.join(__dirname, "..", "..", "deployments", name);
export const readDeployment = (name: string) => JSON.parse(fs.readFileSync(deploymentFile(name), "utf8"));
export const writeDeployment = (name: string, data: unknown) => fs.writeFileSync(deploymentFile(name), JSON.stringify(data, null, 2) + "\n");

export interface Terms { item: string; quantity: number; maxDays: number; doneWhen?: string; proof?: string; ref: string }
export interface Delivery { item: string; quantity: number; fileHash?: string }
export const hashTerms = (terms: Terms) => ethers.id(canonicalTerms(terms));
export const hashDelivery = (delivery: Delivery) => ethers.id(canonicalDelivery(delivery));
export const newRef = () => ethers.hexlify(ethers.randomBytes(8));

const RELEASE_WINDOW = 7 * DAY;

/** Deploys the three contracts and connects the escrow to the registry. */
export async function deployProtocol(owner: string, resolutionWindow = parameters.resolutionWindowSeconds) {
  const profile = await ethers.deployContract("Profile");
  await profile.waitForDeployment();
  const reputation = await ethers.deployContract("Reputation", [owner]);
  await reputation.waitForDeployment();
  const escrow = await ethers.deployContract("Escrow", [
    await reputation.getAddress(),
    ethers.parseEther(parameters.minAmountEth),
    parameters.responseWindowSeconds,
    resolutionWindow,
  ]);
  await escrow.waitForDeployment();
  await (await reputation.setProtocolReporter(await escrow.getAddress(), true)).wait();
  return { profile, reputation, escrow };
}

/** Connects an escrow to a Kleros court. The settings are in deployments/jury.json. Kleros shows a
 *  case only if `policyURI`, the rules jurors follow, is an IPFS address. */
export async function deployJury(escrow: any, kleros: { chainId: string; court: string; evidence: string; templates: string }, policyURI = "") {
  const courtSettings = ethers.AbiCoder.defaultAbiCoder().encode(["uint256", "uint256", "uint256"], [jury.courtId, jury.jurors, jury.disputeKit]);
  const template = JSON.stringify({ ...jury.template, policyURI, arbitratorChainID: kleros.chainId, arbitratorAddress: kleros.court });
  const arbiter = await ethers.deployContract("KlerosArbiter", [await escrow.getAddress(), kleros.court, courtSettings, kleros.evidence, kleros.templates, template]);
  await arbiter.waitForDeployment();
  return arbiter;
}

/** The practice court plays all three Kleros parts: court, evidence and question. */
export const practiceKleros = async (court: any) => {
  const address = await court.getAddress();
  return { chainId: "31337", court: address, evidence: address, templates: address };
};

/** The deployed contracts on a live network, or fresh ones locally. */
export async function useProtocol(owner: string) {
  if (!isLive()) return deployProtocol(owner);
  const d = readDeployment(`${network.name}.json`);
  return {
    profile: await ethers.getContractAt("Profile", d.profile),
    reputation: await ethers.getContractAt("Reputation", d.reputation),
    escrow: await ethers.getContractAt("Escrow", d.escrow),
  };
}

/** Opens a deal, has the seller accept it and the buyer fund it. Returns its number. */
export async function startDeal(escrow: any, platform: any, buyer: any, seller: any, amount: bigint, terms: Terms): Promise<bigint> {
  const tx = await escrow.connect(platform)
    .createEscrow(buyer.address, seller.address, amount, hashTerms(terms), terms.maxDays * DAY, RELEASE_WINDOW);
  const receipt = await tx.wait();
  const id = receipt.logs.map((l: any) => escrow.interface.parseLog(l)).find((e: any) => e?.name === "EscrowCreated").args.escrowId;
  await (await escrow.connect(seller).acceptDeal(id)).wait();
  await (await escrow.connect(buyer).fundEscrow(id, { value: amount })).wait();
  return id;
}

/** New wallets for demo accounts, each sent a little ETH for network fees. */
export async function fundedWallets(count: number, eth: string) {
  const [owner] = await ethers.getSigners();
  const wallets = Array.from({ length: count }, () => ethers.Wallet.createRandom().connect(ethers.provider));
  for (const w of wallets) await (await owner.sendTransaction({ to: w.address, value: ethers.parseEther(eth) })).wait();
  return wallets;
}
