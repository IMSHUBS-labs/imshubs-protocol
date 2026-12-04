import * as fs from "fs";
import * as path from "path";

// Writes app/config.json from the deployment files and prints the worker settings.
//   WORKER_URL=https://imshubs-worker.<you>.workers.dev npm run app:config
const root = path.join(__dirname, "..");
const d = JSON.parse(fs.readFileSync(path.join(root, "deployments", "sepolia.json"), "utf8"));
const seedsFile = path.join(root, "deployments", "sepolia-seeds.json");
const seeds = fs.existsSync(seedsFile)
  ? JSON.parse(fs.readFileSync(seedsFile, "utf8")).filter((m: any) => m.role === "seller").map((m: any) => `${m.name}.imshubs.eth`)
  : [];
const config = {
  chainId: 11155111,
  rpc: "https://ethereum-sepolia-rpc.publicnode.com",
  workerUrl: process.env.WORKER_URL || "",
  walletConnectProjectId: process.env.WC_PROJECT_ID || "",
  ensParent: "imshubs.eth",
  profile: d.profile,
  reputation: d.reputation,
  escrow: d.escrow,
  seeds,
};
fs.writeFileSync(path.join(root, "app", "config.json"), JSON.stringify(config, null, 2) + "\n");
console.log("Wrote app/config.json");
console.log("\nWorker variables (public addresses) for worker/wrangler.toml:");
console.log(`PROFILE_ADDRESS = "${d.profile}"\nREPUTATION_ADDRESS = "${d.reputation}"\nESCROW_ADDRESS = "${d.escrow}"`);
