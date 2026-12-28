// Local stack for browser testing: serves the server on :8787 and the web app on :8788, with a
// config that points at the local contracts. GET :8787/__down and /__up switch the server off and on.
// /__jury and /__person change who judges new deals, and /__rule/CASE/RULING gives the jury's final ruling.
import fs from "fs";
import http from "http";
import path from "path";
import worker from "../src/index.js";
import { arbiter, chain, owner, platform, rpc, send, startStack } from "./stack.mjs";

const { profile, reputation, escrow, practice, court, jury, env } = await startStack();
env.DEALS_PER_WALLET_PER_HOUR = "50"; // the browser test opens many deals from one wallet
let down = false;
http.createServer(async (req, res) => {
  if (req.url === "/__down" || req.url === "/__up") { down = req.url === "/__down"; return res.end("ok"); }
  const [, command, id, ruling] = req.url.split("/");
  if (command === "__jury" || command === "__person") {
    await send(owner, reputation, "Reputation", "approvePlatform", [platform.address, "Imshubs Demo", command === "__jury" ? jury : arbiter.address]);
    return res.end("ok");
  }
  if (command === "__rule") {
    await send(owner, court, "PracticeCourt", "vote", [BigInt(id), BigInt(ruling)]);
    await send(owner, court, "PracticeCourt", "closeAppeals", [BigInt(id)]);
    return res.end("ok");
  }
  if (down) return req.destroy();
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const r = await worker.fetch(new Request(`http://localhost:8787${req.url}`, { method: req.method, body: ["GET", "OPTIONS"].includes(req.method) ? undefined : Buffer.concat(chunks) }), env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(await r.text());
}).listen(8787);

const config = JSON.stringify({ chainId: chain.id, rpc, workerUrl: "http://localhost:8787", ensParent: env.ENS_NAME, profile, reputation, escrow, deployBlock: 0, practice: { reputation: practice, deployBlock: 0 }, jury, demoMembers: [] });
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png" };
http.createServer((req, res) => {
  const url = req.url.split("?")[0];
  if (url === "/config.json") { res.writeHead(200, { "content-type": types[".json"] }); return res.end(config); }
  const root = path.resolve("app"), file = path.join(root, url === "/" ? "index.html" : url);
  if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": types[path.extname(file)] || "text/plain" });
  res.end(fs.readFileSync(file));
}).listen(8788, () => console.log("READY"));
