import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";
import { evaluateDelivery, hashTerms, Terms } from "./agents/policy";

// Seeds the marketplace with named members and real reputation history, so the directory is
// never empty. Each member gets its own wallet, an Imshubs profile, and deals settled through
// Escrow by the buyer agent's rules. Run once: npm run seed:sepolia
// The deployer wallet acts as the approved platform. ENS records are written by npm run ens:set.

const DAY = 24 * 60 * 60;
const amount = ethers.parseEther("0.0003");

const members = [
  { name: process.env.BUYER_NAME || "amaka", role: "buyer", history: [] as boolean[] },
  { name: "tunde", role: "seller", history: [true, true, true] },
  { name: "ngozi", role: "seller", history: [true, true, false, true] },
  { name: "kemi", role: "seller", history: [true] },
];

const terms: Terms = { item: "market report", quantity: 4, maxDays: 7 };

async function main() {
  const [owner] = await ethers.getSigners();
  const live = network.name !== "hardhat";
  const d = live
    ? JSON.parse(fs.readFileSync(path.join(__dirname, "..", "deployments", `${network.name}.json`), "utf8"))
    : null;
  const profile = d ? await ethers.getContractAt("Profile", d.profile) : await ethers.deployContract("Profile");
  const reputation = d ? await ethers.getContractAt("Reputation", d.reputation) : await ethers.deployContract("Reputation", [owner.address]);
  const escrow = d
    ? await ethers.getContractAt("Escrow", d.escrow)
    : await ethers.deployContract("Escrow", [await reputation.getAddress(), 3 * DAY]);
  if (!d) {
    await reputation.setReporter(await escrow.getAddress(), true);
    await reputation.approvePlatform(owner.address, "Imshubs Marketplace");
  } else if (!(await reputation.isPlatform(owner.address))) {
    await (await reputation.approvePlatform(owner.address, "Imshubs Marketplace")).wait();
  }

  const wallets = members.map(() => ethers.Wallet.createRandom().connect(ethers.provider));
  for (const w of wallets) await (await owner.sendTransaction({ to: w.address, value: ethers.parseEther("0.004") })).wait();
  const buyer = wallets[0];

  for (const [i, m] of members.entries()) {
    await (await profile.connect(wallets[i]).createProfile(m.name, `ens://${m.name}.imshubs.eth`)).wait();
    for (const honest of m.history) {
      const termsHash = hashTerms(terms);
      await (await escrow.connect(owner).createEscrow(buyer.address, wallets[i].address, amount, termsHash, 7 * DAY)).wait();
      const id = (await escrow.nextEscrowId()) - 1n;
      await (await escrow.connect(buyer).fundEscrow(id, { value: amount })).wait();
      const delivery = { item: terms.item, quantity: honest ? 4 : 2, days: 5, termsHash };
      const decision = evaluateDelivery(terms, delivery);
      if (decision.action === "release") await (await escrow.connect(buyer).release(id)).wait();
      else {
        await (await escrow.connect(buyer).raiseDispute(id, decision.reasons.join("; "))).wait();
        await (await escrow.connect(owner).resolveDispute(id, buyer.address)).wait();
      }
    }
    console.log(`${m.name}.imshubs.eth  ${wallets[i].address}  score ${await reputation.getReputation(wallets[i].address)}`);
  }

  if (live) {
    const out = members.map((m, i) => ({ name: m.name, role: m.role, address: wallets[i].address }));
    fs.writeFileSync(path.join(__dirname, "..", "deployments", `${network.name}-seeds.json`), JSON.stringify(out, null, 2) + "\n");
    console.log(`Saved deployments/${network.name}-seeds.json`);
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
