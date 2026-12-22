// End-to-end check of the server against a local Hardhat node. Run through worker/test/run.sh.
import { keccak256, parseEther, toBytes } from "viem";
import { claimMessage, dealMessage } from "../../app/messages.js";
import { canonicalDelivery } from "../../app/policy.js";
import { artifact, arbiter, buyer, platform, pub, seller, send, startStack, stranger } from "./stack.mjs";

const { escrow, reputation, profile, store, env, call } = await startStack();
const assert = (cond, msg) => { if (!cond) { console.error("FAIL:", msg); process.exit(1); } console.log("ok:", msg); };
const refused = (r, status, msg) => assert(r.status === status, `${msg} (${r.data.error})`);

let n = 0;
const fresh = () => ({ expires: Math.floor(Date.now() / 1000) + 300, nonce: `n${++n}` });
const terms = () => ({ item: "Market report", quantity: 4, maxDays: 7, ref: `0x${++n}` });
async function request(over = {}, signer = buyer) {
  const body = { buyer: buyer.address, seller: seller.address, amountWei: parseEther("0.005").toString(), terms: terms(), ...fresh(), ...over };
  body.signature = await signer.signMessage({ message: dealMessage(body) });
  return body;
}

// A full deal, with its details kept by the server
const body = await request();
const opened = await call("POST", "/deal", body);
assert(opened.status === 200, `deal opened (${opened.data.id})`);
const id = opened.data.id, bid = BigInt(id);
assert((await call("GET", `/deal/${id}`)).data.arbiter === arbiter.address, "the deal names the platform's arbiter");
for (const who of [buyer, seller, arbiter]) assert((await call("GET", `/deals/${who.address}`)).data.ids.includes(id), "listed for each side and the arbiter");
await send(seller, escrow, "Escrow", "acceptDeal", [bid]);
await send(buyer, escrow, "Escrow", "fundEscrow", [bid], BigInt(body.amountWei));
const delivery = { item: "market report", quantity: 4, fileHash: "" };
refused(await call("POST", "/details", { id, delivery }), 400, "a delivery note is refused before it is on-chain");
await send(seller, escrow, "Escrow", "markDelivered", [bid, keccak256(toBytes(canonicalDelivery(delivery)))]);
assert((await call("POST", "/details", { id, delivery })).status === 200, "the matching delivery note is stored");
refused(await call("POST", "/details", { id, delivery: { ...delivery, quantity: 1 } }), 400, "a changed delivery note is refused");
refused(await call("POST", "/details", { id, terms: { ...body.terms, quantity: 1 } }), 400, "changed terms are refused");
await send(buyer, escrow, "Escrow", "release", [bid]);
const done = (await call("GET", `/deal/${id}`)).data;
assert(done.state === "Completed" && done.delivery.quantity === 4 && done.terms.quantity === 4, "the deal completes with its details");
assert((await pub.readContract({ address: reputation, abi: artifact("Reputation").abi, functionName: "getReputation", args: [seller.address] })) === 10n, "the seller's score is 10");

// A lost server copy can be put back by anyone who kept one
for (const k of store.keys()) if (k.endsWith(`:deal:${id}`)) store.delete(k);
assert((await call("GET", `/deal/${id}`)).status === 404, "the server copy is gone");
assert((await call("POST", "/details", { id, terms: body.terms, delivery })).status === 200, "and can be restored from a kept copy");

// The server has no way to settle a dispute
refused(await call("POST", "/resolve", { id }), 404, "there is no route that settles disputes");
const second = (await call("POST", "/deal", await request())).data.id;
await send(seller, escrow, "Escrow", "acceptDeal", [BigInt(second)]);
await send(buyer, escrow, "Escrow", "fundEscrow", [BigInt(second)], BigInt(body.amountWei));
await send(seller, escrow, "Escrow", "markDelivered", [BigInt(second), `0x${"11".repeat(32)}`]);
await send(buyer, escrow, "Escrow", "raiseDispute", [BigInt(second), "nothing arrived"]);
await send(seller, escrow, "Escrow", "answerDispute", [BigInt(second), "it was sent"]);
const byPlatform = await send(platform, escrow, "Escrow", "resolveDispute", [BigInt(second), seller.address]).then(() => "ruled", (e) => String(e));
assert(/NotArbiter/.test(byPlatform), "the platform's own key cannot settle one either");
await send(arbiter, escrow, "Escrow", "resolveDispute", [BigInt(second), buyer.address]);
assert((await call("GET", `/deal/${second}`)).data.state === "Resolved", "the arbiter can");

// Requests the server refuses
refused(await call("POST", "/deal", body), 409, "a used request cannot be sent again");
refused(await call("POST", "/deal", await request({ expires: Math.floor(Date.now() / 1000) - 1 })), 400, "an expired request");
refused(await call("POST", "/deal", await request({ expires: Math.floor(Date.now() / 1000) + 86400 })), 400, "a request that lives too long");
refused(await call("POST", "/deal", await request({}, seller)), 401, "a request signed by someone else");
refused(await call("POST", "/deal", await request({ amountWei: parseEther("5").toString() })), 400, "an oversized deal");
refused(await call("POST", "/deal", await request({ amountWei: "-1" })), 400, "a nonsense amount");
refused(await call("POST", "/deal", await request({ terms: { ...terms(), maxDays: 61 } })), 400, "a delivery time that is too long");
refused(await call("POST", "/deal", await request({ seller: buyer.address })), 400, "a deal with yourself");
const before = await pub.getTransactionCount({ address: platform.address });
refused(await call("POST", "/deal", await request({ amountWei: "1" })), 400, "a dust deal");
assert((await pub.getTransactionCount({ address: platform.address })) === before, "and no gas is spent on it");
refused(await call("GET", "/deal/abc"), 400, "a bad deal number");
refused(await call("GET", "/constructor"), 404, "an unknown route");

// Names need a matching profile
const claim = { address: stranger.address, username: "tunde", ...fresh() };
claim.signature = await stranger.signMessage({ message: claimMessage(claim) });
refused(await call("POST", "/claim", claim), 403, "a name without a profile");
assert((await call("GET", "/names")).data.names.length === 0, "the name list starts empty");
void profile;

// Limits and status
env.DEALS_PER_DAY = "0";
refused(await call("POST", "/deal", await request()), 429, "the daily limit for everyone together");
const { platform: p } = (await call("GET", "/status")).data;
assert(p.address === platform.address && p.low === false, "status shows the platform wallet and its balance");
env.LOW_BALANCE_WEI = parseEther("1000000").toString();
assert((await call("GET", "/status")).data.platform.low === true, "status warns when the balance is low");
assert((await call("GET", "/limits")).data.releaseDays === 7, "limits are readable by the app");
console.log("ALL SERVER CHECKS PASSED");
