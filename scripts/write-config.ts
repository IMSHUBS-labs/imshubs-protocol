import * as fs from "fs";
import * as path from "path";

// Copies the deployed addresses into the app and the server settings, so they are never typed twice.
//   npm run app:config
// Optional: WORKER_URL, WC_PROJECT_ID, and ENS_UNIVERSAL_RESOLVER (only if the names live on an
// older ENS deployment). Everything else in app/config.json is kept as it is.
const root = path.join(__dirname, "..");
const read = (file: string) => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
const d = read("deployments/sepolia.json");
const { ensUniversalResolver: _old, practice: _practice, jury: _jury, ...current } = read("app/config.json");
const resolver = process.env.ENS_UNIVERSAL_RESOLVER;

const config = {
  ...current,
  workerUrl: process.env.WORKER_URL || current.workerUrl,
  walletConnectProjectId: process.env.WC_PROJECT_ID || current.walletConnectProjectId,
  ...(resolver && { ensUniversalResolver: resolver }),
  profile: d.profile,
  reputation: d.reputation,
  escrow: d.escrow,
  deployBlock: d.deployBlock,
  ...(d.practice && { practice: { reputation: d.practice, deployBlock: d.practiceBlock } }),
  ...(d.juryArbiter && { jury: d.juryArbiter }),
  demoMembers: read("deployments/sepolia-seeds.json").map((m: { name: string }) => `${m.name}.${current.ensParent}`),
};
fs.writeFileSync(path.join(root, "app/config.json"), JSON.stringify(config, null, 2) + "\n");

const vars = {
  CHAIN_ID: String(config.chainId), ENS_NAME: config.ensParent, ...(resolver && { ENS_UNIVERSAL_RESOLVER: resolver }),
  PROFILE_ADDRESS: d.profile, REPUTATION_ADDRESS: d.reputation, ESCROW_ADDRESS: d.escrow,
  ...(d.practice && { PRACTICE_REPUTATION_ADDRESS: d.practice }),
};
const block = Object.entries(vars).map(([k, v]) => `${k} = "${v}"`).join("\n");
const toml = path.join(root, "worker/wrangler.toml");
const text = fs.readFileSync(toml, "utf8");
const updated = text.replace(/# <generated>[\s\S]*# <\/generated>/, `# <generated>\n${block}\n# </generated>`);
if (!text.includes("# <generated>")) throw new Error("worker/wrangler.toml has no generated section");
fs.writeFileSync(toml, updated);
console.log("Updated app/config.json and worker/wrangler.toml");
