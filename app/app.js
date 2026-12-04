import {
  createPublicClient, createWalletClient, custom, http, parseAbi, parseEther, formatEther, isAddress, getAddress,
  sepolia, normalize,
} from "./vendor/viem.js";
import { evaluateDelivery } from "./policy.js";
import { dealMessage, deliveryMessage, claimMessage } from "./messages.js";

const cfg = await (await fetch("config.json", { cache: "no-store" })).json();
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const short = (a) => `${a.slice(0, 6)}...${a.slice(-4)}`;
const txLink = (h) => `<a href="https://sepolia.etherscan.io/tx/${esc(h)}" target="_blank" rel="noopener">view transaction</a>`;

const profileAbi = parseAbi([
  "function createProfile(string username, string profileURI)",
  "function getProfile(address user) view returns ((string username, string profileURI, uint64 createdAt))",
  "function hasProfile(address user) view returns (bool)",
]);
const repAbi = parseAbi([
  "function getReputation(address user) view returns (uint256)",
  "function getOutcomeCount(address user) view returns (uint256)",
]);
const escrowAbi = parseAbi([
  "function fundEscrow(uint256 escrowId) payable",
  "function release(uint256 escrowId)",
  "function raiseDispute(uint256 escrowId, string reason)",
  "function withdraw()",
  "function pendingWithdrawals(address) view returns (uint256)",
]);

const pub = createPublicClient({ chain: sepolia, transport: http(cfg.rpc) });
let wallet = null;
let account = null;


// Plain-language messages for the errors people actually hit.
function explain(e) {
  const raw = String(e?.shortMessage || e?.message || e);
  const code = e?.code ?? e?.cause?.code;
  if (code === 4001 || /user rejected|denied/i.test(raw)) return "You cancelled the request in your wallet. Nothing was sent.";
  if (code === -32002 && /already pending/i.test(raw)) return "Your wallet already has a request waiting. Open it and approve or reject it, then try again.";
  if (/Requested resource not available|Invalid parameters were provided/i.test(raw)) {
    return `${esc(raw)}<br><small>This usually means your wallet's Sepolia connection is struggling, not that Imshubs failed. In your wallet open Settings, Networks, Sepolia, and set the RPC URL to ${esc(cfg.rpc)}, then try again.</small>`;
  }
  if (/insufficient funds/i.test(raw)) return "This wallet does not have enough Sepolia ETH for the transaction and gas. Use a faucet, then try again.";
  if (/chain|network/i.test(raw) && /mismatch|switch|expected/i.test(raw)) return "Your wallet is on a different network. Switch it to Sepolia and try again.";
  return esc(raw);
}

const setStatus = (html) => { $("status").innerHTML = html; };
const busy = async (button, work) => {
  if (button) button.disabled = true;
  try { return await work(); }
  catch (e) { setStatus(`<span class="bad">${explain(e)}</span>`); }
  finally { if (button) button.disabled = false; }
};
const needWallet = () => { if (!account) throw new Error("Connect your wallet first"); };

// ---------- wallet ----------
let provider = null;

async function qrProvider() {
  if (!cfg.walletConnectProjectId) return null;
  const { EthereumProvider } = await import("./vendor/walletconnect.js");
  const wc = await EthereumProvider.init({
    projectId: cfg.walletConnectProjectId,
    chains: [cfg.chainId],
    showQrModal: true,
    rpcMap: { [cfg.chainId]: cfg.rpc },
    metadata: { name: "Imshubs", description: "Portable reputation and non-custodial escrow", url: location.origin, icons: [] },
  });
  if (!wc.session) await wc.connect();
  return wc;
}

async function connect(forceQr = false) {
  provider = forceQr || !window.ethereum ? await qrProvider() : window.ethereum;
  if (!provider) {
    $("banner").hidden = false;
    $("banner").innerHTML = "No wallet found in this browser. Install the MetaMask extension and reload, or open this page inside a wallet app's browser on your phone.";
    return;
  }
  const [addr] = await provider.request({ method: "eth_requestAccounts" });
  if (provider === window.ethereum) {
    try {
      await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0xaa36a7" }] });
    } catch (e) {
      if (e.code === 4902) {
        await provider.request({ method: "wallet_addEthereumChain", params: [{ chainId: "0xaa36a7", chainName: "Sepolia", nativeCurrency: { name: "Sepolia ETH", symbol: "ETH", decimals: 18 }, rpcUrls: [cfg.rpc], blockExplorerUrls: ["https://sepolia.etherscan.io"] }] });
      } else throw e;
    }
  }
  account = getAddress(addr);
  wallet = createWalletClient({ account, chain: sepolia, transport: custom(provider) });
  $("connect").textContent = short(account);
  const bal = await pub.getBalance({ address: account });
  $("banner").hidden = bal > parseEther("0.002");
  $("banner").innerHTML = `Your wallet has ${formatEther(bal)} Sepolia ETH. Get free test ETH from <a href="https://cloud.google.com/application/web3/faucet/ethereum/sepolia" target="_blank" rel="noopener">Google's Sepolia faucet</a> or <a href="https://www.alchemy.com/faucets/ethereum-sepolia" target="_blank" rel="noopener">Alchemy's</a>, then come back.`;
  await Promise.all([renderAccount(), renderDeals()]);
}
$("connect").onclick = (e) => busy(e.target, () => connect(false));
if (cfg.walletConnectProjectId) {
  $("qr-connect").hidden = false;
  $("qr-connect").onclick = (e) => { e.preventDefault(); busy(null, () => connect(true)); };
}
const hookEvents = (p) => { p?.on?.("accountsChanged", () => location.reload()); p?.on?.("disconnect", () => location.reload()); };
hookEvents(window.ethereum);

// ---------- identity ----------
async function resolveIdentity(input) {
  const value = input.trim();
  if (isAddress(value)) return { address: getAddress(value), name: null };
  const name = normalize(value.includes(".") ? value : `${value}.${cfg.ensParent}`);
  const [text, addr] = await Promise.all([
    pub.getEnsText({ name, key: "imshubs.address" }).catch(() => null),
    pub.getEnsAddress({ name }).catch(() => null),
  ]);
  const address = text || addr;
  if (!address) throw new Error(`${name} does not resolve to an address`);
  return { address: getAddress(address), name };
}

async function trustCard(input) {
  const { address, name } = await resolveIdentity(input);
  const t = (key) => (name ? pub.getEnsText({ name, key }).catch(() => null) : null);
  const [score, count, context, role, repContract, hasProfile] = await Promise.all([
    pub.readContract({ address: cfg.reputation, abi: repAbi, functionName: "getReputation", args: [address] }),
    pub.readContract({ address: cfg.reputation, abi: repAbi, functionName: "getOutcomeCount", args: [address] }),
    t("agent-context"), t("imshubs.role"), t("imshubs.reputation-contract"),
    pub.readContract({ address: cfg.profile, abi: profileAbi, functionName: "hasProfile", args: [address] }),
  ]);
  let username = null;
  if (hasProfile) username = (await pub.readContract({ address: cfg.profile, abi: profileAbi, functionName: "getProfile", args: [address] })).username;
  const linked = name && username && name.split(".")[0] === username;
  const outcomes = `${esc(count)} recorded ${Number(count) === 1 ? "outcome" : "outcomes"}`;
  return `<div class="card trust"><div class="top"><div class="score">${esc(score)}</div>
    <div><strong>live portable reputation</strong><br><small>${outcomes}, read from the chain just now</small></div></div>
    <div class="chips">${role ? `<span class="chip">${esc(role)}</span>` : ""}${linked ? '<span class="chip good">profile matches ENS name</span>' : ""}${hasProfile ? '<span class="chip">on-chain profile</span>' : ""}</div>
    <dl><dt>Name</dt><dd>${esc(name || "(no ENS name)")}</dd>
    <dt>Wallet</dt><dd>${esc(address)}</dd>
    <dt>Profile</dt><dd>${esc(username || "none")}</dd>
    ${context ? `<dt>Agent context</dt><dd>${esc(context)}</dd>` : ""}
    ${repContract ? `<dt>Reputation contract</dt><dd>${esc(repContract)}</dd>` : ""}</dl></div>`;
}

// One card per member: name, live score and outcome count.
function memberCard(name, into) {
  const el = document.createElement("div");
  el.className = "card";
  el.innerHTML = `<strong>${esc(name)}</strong><br><small>loading...</small>`;
  into.append(el);
  resolveIdentity(name).then(async ({ address }) => {
    const [score, count] = await Promise.all([
      pub.readContract({ address: cfg.reputation, abi: repAbi, functionName: "getReputation", args: [address] }),
      pub.readContract({ address: cfg.reputation, abi: repAbi, functionName: "getOutcomeCount", args: [address] }),
    ]);
    el.innerHTML = `<strong>${esc(name)}</strong><div class="score">${esc(score)}</div><small>${esc(count)} ${Number(count) === 1 ? "outcome" : "outcomes"}<br>${esc(short(address))}</small><div class="actions"><button class="alt">View</button></div>`;
    el.querySelector("button").onclick = () => { $("q").value = name; $("search").requestSubmit(); };
  }).catch(() => { el.innerHTML = `<strong>${esc(name)}</strong><br><small class="bad">could not resolve</small>`; });
}

// Every known member name: the seeded sellers plus names claimed in the app.
async function allNames() {
  const claimed = cfg.workerUrl ? await api("/names").then((r) => r.names.map((n) => n.name)).catch(() => []) : [];
  return [...new Set([...cfg.seeds, ...claimed])];
}

// Typing part of a name lists every member whose name contains it.
async function searchMembers(text) {
  const needle = text.trim().toLowerCase().replace(/\.imshubs\.eth$/, "");
  const names = (await allNames()).filter((n) => n.toLowerCase().includes(needle));
  const box = $("card");
  box.innerHTML = "";
  if (!names.length) { box.innerHTML = `<small>No member name contains "${esc(needle)}". Try another spelling, or paste a full ENS name or a 0x address.</small>`; return; }
  const grid = document.createElement("div");
  grid.className = "grid";
  box.append(grid);
  names.forEach((n) => memberCard(n, grid));
}

const looksExact = (v) => isAddress(v.trim()) || /\.[a-z]{2,}$/i.test(v.trim());
$("search").onsubmit = (e) => {
  e.preventDefault();
  busy(null, async () => {
    const q = $("q").value;
    if (!q.trim()) return;
    $("card").innerHTML = "Looking up...";
    if (looksExact(q)) $("card").innerHTML = await trustCard(q);
    else await searchMembers(q);
    setStatus("");
  }).catch(() => {});
};
let typing;
$("q").oninput = () => {
  clearTimeout(typing);
  const v = $("q").value;
  if (v.trim().length < 2 || looksExact(v)) return;
  typing = setTimeout(() => busy(null, () => searchMembers(v)), 300);
};

async function renderDirectory() {
  const box = $("directory");
  box.innerHTML = "";
  const names = await allNames();
  if (!names.length) { box.innerHTML = "<small>No members yet.</small>"; return; }
  names.forEach((n) => memberCard(n, box));
}

// ---------- account ----------
async function renderAccount() {
  if (!account) { $("acct-state").innerHTML = "<p>Connect your wallet to sign up.</p>"; return; }
  const has = await pub.readContract({ address: cfg.profile, abi: profileAbi, functionName: "hasProfile", args: [account] });
  $("signup").hidden = has; $("claim").hidden = !has;
  if (!has) { $("acct-state").innerHTML = `<p>Wallet ${esc(short(account))}. No profile yet.</p>`; return; }
  const p = await pub.readContract({ address: cfg.profile, abi: profileAbi, functionName: "getProfile", args: [account] });
  const name = `${p.username}.${cfg.ensParent}`;
  const claimed = await pub.getEnsText({ name, key: "imshubs.address" }).catch(() => null);
  $("acct-state").innerHTML = `<div class="card"><strong>${esc(p.username)}</strong><br><small>${claimed ? `ENS name <b>${esc(name)}</b> is live` : "ENS name not claimed yet"}</small></div>`;
  $("claim").hidden = !!claimed;
}

$("signup").onsubmit = (e) => { e.preventDefault(); busy(e.submitter, async () => {
  needWallet();
  const username = $("username").value.trim().toLowerCase();
  if (!/^[a-z0-9-]{3,32}$/.test(username)) throw new Error("Use 3 to 32 letters, digits or hyphens");
  setStatus("Confirm the transaction in your wallet...");
  const hash = await wallet.writeContract({ address: cfg.profile, abi: profileAbi, functionName: "createProfile", args: [username, `ens://${username}.${cfg.ensParent}`] });
  setStatus("Waiting for Sepolia to confirm...");
  await pub.waitForTransactionReceipt({ hash });
  setStatus(`Profile created. ${txLink(hash)}`);
  await renderAccount();
}); };

async function post(path, body) {
  if (!cfg.workerUrl) throw new Error("Server address is not configured yet");
  const res = await fetch(cfg.workerUrl + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

$("claim-btn").onclick = (e) => busy(e.target, async () => {
  needWallet();
  const p = await pub.readContract({ address: cfg.profile, abi: profileAbi, functionName: "getProfile", args: [account] });
  const body = { username: p.username, address: account };
  setStatus("Sign the message in your wallet (no cost)...");
  body.signature = await wallet.signMessage({ message: claimMessage(body) });
  setStatus("Writing your ENS records on Sepolia, this can take a minute...");
  const r = await post("/claim", body);
  setStatus(`You now own the name ${esc(r.name)}. ${txLink(r.tx)}`);
  await renderAccount();
  renderDirectory();
});

// ---------- deals ----------
$("newdeal").onsubmit = (e) => { e.preventDefault(); busy(e.submitter, async () => {
  needWallet();
  const { address: seller } = await resolveIdentity($("d-seller").value);
  const terms = { item: $("d-item").value.trim(), quantity: Number($("d-qty").value), maxDays: Number($("d-days").value) };
  const amountWei = parseEther($("d-amt").value || "0").toString();
  const body = { buyer: account, seller, amountWei, terms };
  setStatus("Sign the deal request in your wallet (no cost)...");
  body.signature = await wallet.signMessage({ message: dealMessage(body) });
  setStatus("Opening the deal on Sepolia...");
  const r = await post("/deal", body);
  setStatus(`Deal #${esc(r.id)} opened. Next step: fund it below. ${txLink(r.tx)}`);
  await renderDeals();
}); };

async function api(path) {
  const res = await fetch(cfg.workerUrl + path);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

async function renderDeals() {
  const box = $("deal-list");
  if (!account) { box.innerHTML = "<small>Connect your wallet to see your deals.</small>"; return; }
  if (!cfg.workerUrl) { box.innerHTML = "<small>Server not configured.</small>"; return; }
  const { ids } = await api(`/deals/${account}`);
  const pending = await pub.readContract({ address: cfg.escrow, abi: escrowAbi, functionName: "pendingWithdrawals", args: [account] });
  box.innerHTML = pending > 0n ? `<div class="card">You have ${formatEther(pending)} ETH ready to withdraw. <div class="actions"><button id="wd">Withdraw</button></div></div>` : "";
  if (pending > 0n) $("wd").onclick = (e) => busy(e.target, async () => { const h = await wallet.writeContract({ address: cfg.escrow, abi: escrowAbi, functionName: "withdraw" }); await pub.waitForTransactionReceipt({ hash: h }); setStatus(`Withdrawn. ${txLink(h)}`); await renderDeals(); });
  if (!ids.length) { box.innerHTML += "<small>No deals yet.</small>"; return; }
  for (const id of ids.slice().reverse()) {
    const d = await api(`/deal/${id}`);
    const isBuyer = d.buyer === account, isSeller = d.seller === account;
    const rec = evaluateDelivery(d.terms, d.delivery);
    const el = document.createElement("div");
    el.className = "card";
    el.innerHTML = `<strong>Deal #${esc(id)}</strong> <span class="tag">${esc(d.state)}</span> <small>${isBuyer ? "you are the buyer" : "you are the seller"}</small>
      <dl><dt>Terms</dt><dd>${esc(d.terms.quantity)} x ${esc(d.terms.item)} within ${esc(d.terms.maxDays)} days</dd>
      <dt>Amount</dt><dd>${esc(formatEther(BigInt(d.amount)))} ETH</dd>
      <dt>Delivery</dt><dd>${d.delivery ? `${esc(d.delivery.quantity)} x ${esc(d.delivery.item)} in ${esc(d.delivery.days)} days` : "not submitted"}</dd>
      ${d.state === "Funded" ? `<dt>Agent says</dt><dd><b class="${rec.action === "release" ? "ok" : "bad"}">${esc(rec.action)}</b>: ${esc(rec.reasons.join("; "))}</dd>` : ""}</dl><div class="actions"></div>`;
    const actions = el.querySelector(".actions");
    const add = (label, cls, work) => { const b = document.createElement("button"); b.textContent = label; if (cls) b.className = cls; b.onclick = () => busy(b, async () => { await work(); await renderDeals(); }); actions.append(b); };
    const send = async (fn, args, value) => {
      setStatus("Confirm in your wallet...");
      const h = await wallet.writeContract({ address: cfg.escrow, abi: escrowAbi, functionName: fn, args, value });
      setStatus("Waiting for Sepolia to confirm...");
      await pub.waitForTransactionReceipt({ hash: h });
      setStatus(`Done. ${txLink(h)}`);
    };
    if (isBuyer && d.state === "Created") add(`Fund ${formatEther(BigInt(d.amount))} ETH into escrow`, "", () => send("fundEscrow", [BigInt(id)], BigInt(d.amount)));
    if (isBuyer && d.state === "Funded") {
      add("Release funds", rec.action === "release" ? "rec" : "alt", () => send("release", [BigInt(id)]));
      add("Dispute", rec.action === "dispute" ? "rec" : "alt", () => send("raiseDispute", [BigInt(id), rec.reasons.join("; ").slice(0, 200)]));
    }
    if (isSeller && d.state === "Funded") {
      const f = document.createElement("div");
      f.innerHTML = `<div class="row"><input placeholder="Item delivered" value="${esc(d.terms.item)}"><input type="number" placeholder="Quantity"><input type="number" placeholder="Days taken"></div>`;
      el.append(f);
      add("Submit delivery", "", async () => {
        const [i, q, dy] = f.querySelectorAll("input");
        const body = { id, delivery: { item: i.value, quantity: Number(q.value), days: Number(dy.value) } };
        body.signature = await wallet.signMessage({ message: deliveryMessage(body) });
        await post("/delivery", body);
        setStatus("Delivery submitted. The buyer's agent will check it.");
      });
    }
    if (d.state === "Disputed") add("Ask the platform to settle (applies the same rules)", "", async () => {
      setStatus("Settling the dispute on Sepolia...");
      const r = await post("/resolve", { id });
      setStatus(`Settled in favour of ${esc(short(r.winner))}: ${esc(r.reasons.join("; "))}. ${txLink(r.tx)}`);
    });
    box.append(el);
  }
}

// ---------- tabs ----------
document.querySelectorAll("nav button").forEach((b) => (b.onclick = () => {
  document.querySelectorAll("nav button").forEach((x) => x.classList.toggle("on", x === b));
  ["discover", "account", "deals", "build"].forEach((t) => ($(t).hidden = t !== b.dataset.tab));
}));

renderDirectory();
renderContracts();
renderAccount();
renderDeals();
const q = new URLSearchParams(location.search).get("name");
if (q) { $("q").value = q; $("search").requestSubmit(); }

function renderContracts() {
  const link = (a) => `<a href="https://sepolia.etherscan.io/address/${esc(a)}" target="_blank" rel="noopener">${esc(a)}</a>`;
  $("contracts").innerHTML = `<dt>Network</dt><dd>Sepolia (${esc(cfg.chainId)})</dd>
    <dt>Reputation</dt><dd>${link(cfg.reputation)}</dd><dt>Profile</dt><dd>${link(cfg.profile)}</dd>
    <dt>Escrow</dt><dd>${link(cfg.escrow)}</dd><dt>ENS parent</dt><dd>${esc(cfg.ensParent)}</dd>`;
}
