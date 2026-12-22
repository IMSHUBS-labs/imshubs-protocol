import { ethers, network } from "hardhat";
import { ENS_PARENT, fundedWallets, hashDelivery, isLive, newRef, startDeal, useProtocol, writeDeployment } from "./lib/protocol";
import parameters from "../deployments/parameters.json";

// Creates labelled demo accounts, so the directory is never empty. They are real wallets with real
// testnet deals, but all of them are ours, and the app marks them as demo accounts.
//   ARBITER_ADDRESS=0x... npm run seed:sepolia
// The owner wallet acts as the platform for these deals. Names are written by npm run ens:set.

const amount = ethers.parseEther(parameters.minAmountEth);
const members = [
  { name: "amaka", role: "buyer", deals: 0 },
  { name: "tunde", role: "seller", deals: 3 },
  { name: "ngozi", role: "seller", deals: 2 },
  { name: "kemi", role: "seller", deals: 1 },
];

async function main() {
  const [owner, localArbiter] = await ethers.getSigners();
  const arbiter = process.env.ARBITER_ADDRESS || (isLive() ? "" : localArbiter.address);
  if (!ethers.isAddress(arbiter)) throw new Error("Set ARBITER_ADDRESS");
  const { profile, reputation, escrow } = await useProtocol(owner.address);
  await (await reputation.approvePlatform(owner.address, "Imshubs demo accounts", arbiter)).wait();

  const wallets = await fundedWallets(members.length, "0.01");
  const buyer = wallets[0];
  for (const [i, m] of members.entries()) {
    const seller = wallets[i];
    await (await profile.connect(seller).createProfile(m.name, `ens://${m.name}.${ENS_PARENT}`)).wait();
    for (let n = 0; n < m.deals; n++) {
      const terms = { item: "market report", quantity: 4, maxDays: 7, ref: newRef() };
      const id = await startDeal(escrow, owner, buyer, seller, amount, terms);
      await (await escrow.connect(seller).markDelivered(id, hashDelivery({ item: terms.item, quantity: terms.quantity }))).wait();
      await (await escrow.connect(buyer).release(id)).wait();
    }
    console.log(`${m.name}.${ENS_PARENT}  ${seller.address}  score ${await reputation.getReputation(seller.address)}`);
  }
  if (isLive()) writeDeployment(`${network.name}-seeds.json`, members.map((m, i) => ({ name: m.name, role: m.role, address: wallets[i].address })));
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
