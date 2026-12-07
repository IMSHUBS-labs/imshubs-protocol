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
const scan = (kind, v) => `https://sepolia.etherscan.io/${kind}/${v}`;
const txLink = (h) => `<a href="${scan("tx", esc(h))}" target="_blank" rel="noopener">View transaction</a>`;
const eth = (wei) => `${Number(formatEther(BigInt(wei))).toLocaleString(undefined, { maximumFractionDigits: 6 })} ETH`;

const profileAbi = parseAbi([
  "function createProfile(string username, string profileURI)",
  "function getProfile(address user) view returns ((string username, string profileURI, uint64 createdAt))",
  "function hasProfile(address user) view returns (bool)",
]);
const repAbi = parseAbi([
  "function getReputation(address user) view returns (uint256)",
  "function getOutcomeCount(address user) view returns (uint256)",
  "function platformName(address platform) view returns (string)",
]);
const [repEvent] = parseAbi(["event ReputationUpdated(address indexed user, address indexed platform, int256 delta, bytes32 contextHash, uint256 newScore)"]);
const escrowAbi = parseAbi([
  "function nextEscrowId() view returns (uint256)",
  "function fundEscrow(uint256 escrowId) payable",
  "function release(uint256 escrowId)",
  "function raiseDispute(uint256 escrowId, string reason)",
  "function claimAfterDeadline(uint256 escrowId)",
  "function claimExpiredDispute(uint256 escrowId)",
  "function getDeal(uint256 escrowId) view returns ((address platform, address buyer, address seller, uint256 amount, bytes32 termsHash, uint64 releaseWindow, uint64 releaseDeadline, uint64 disputeDeadline, uint8 state))",
  "function withdraw()",
  "function pendingWithdrawals(address) view returns (uint256)",
]);

// Reads try each RPC in turn. Only network, timeout and rate-limit failures move to the next one;
// an answer from the chain (including a revert) is returned as it is.
const rpcUrls = [cfg.rpc, ...(cfg.rpcFallbacks || [])];
const rpcTransports = rpcUrls.map((u) => http(u)({ chain: sepolia, retryCount: 0, timeout: 8000 }));
const failover = custom({
  async request(args) {
    let last;
    for (const t of rpcTransports) {
      try { return await t.request(args); }
      catch (e) {
        if (e?.name === "RpcRequestError" || e?.name === "ContractFunctionRevertedError") throw e;
        last = e;
      }
    }
    throw last;
  },
});
// ENS redeployed ENSv2 on Sepolia on 7 Dec 2026. Our names live on the previous deployment,
// so ENS lookups go through the previous Universal Resolver (set in config.json).
const ensChain = cfg.ensUniversalResolver
  ? { ...sepolia, contracts: { ...sepolia.contracts, ensUniversalResolver: { ...sepolia.contracts?.ensUniversalResolver, address: cfg.ensUniversalResolver } } }
  : sepolia;
const pub = createPublicClient({ chain: ensChain, transport: failover });
let provider = null, wallet = null, account = null, myName = null;

// ---------- messages ----------
function explain(e) {
  const raw = String(e?.shortMessage || e?.message || e);
  const code = e?.code ?? e?.cause?.code;
  if (code === 4001 || /user rejected|denied/i.test(raw)) return "You cancelled the request in your wallet. Nothing was sent.";
  if (code === -32002 && /already pending/i.test(raw)) return "Your wallet already has a request waiting. Open it, approve or reject it, then try again.";
  if (/Requested resource not available|Invalid parameters were provided/i.test(raw)) {
    return `${esc(raw)}<br><small>This usually means your wallet's Sepolia connection is struggling, not that Imshubs failed. In your wallet open Settings, Networks, Sepolia, set the RPC URL to ${esc(cfg.rpc)}, then try again.</small>`;
  }
  if (/insufficient funds/i.test(raw)) return "This wallet does not have enough Sepolia ETH for this step and its network fee. Use a faucet, then try again.";
  if (/chain|network/i.test(raw) && /mismatch|switch|expected/i.test(raw)) return "Your wallet is on a different network. Switch it to Sepolia and try again.";
  return esc(raw);
}
let toastTimer;
const setStatus = (html, sticky = false) => {
  $("status").innerHTML = html;
  clearTimeout(toastTimer);
  if (html && !sticky) toastTimer = setTimeout(() => ($("status").innerHTML = ""), 7000);
};
const busy = async (button, work) => {
  if (button) button.disabled = true;
  try { return await work(); }
  catch (e) { setStatus(`<span class="bad">${explain(e)}</span>`); }
  finally { if (button) button.disabled = false; }
};
const needWallet = () => { if (!account) throw new Error("Connect your wallet first"); };

// ---------- confirm and progress dialog ----------
// Every action opens this first: what happens, what it costs, who pays. Then it shows each step as it runs.
function dialog({ title, what, rows, steps, confirm = "Continue" }) {
  return new Promise((resolve) => {
    $("m-title").textContent = title;
    $("m-what").innerHTML = what;
    $("m-rows").innerHTML = rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("");
    $("m-rows").hidden = !rows.length;
    $("m-steps").innerHTML = steps.map((s) => `<li>${esc(s)}</li>`).join("");
    $("m-steps").hidden = true;
    $("m-result").innerHTML = ""; $("m-result").className = "";
    $("modal-confirm").textContent = confirm; $("modal-confirm").hidden = false;
    $("m-cancel").textContent = "Cancel"; $("m-cancel").hidden = false;
    $("modal").hidden = false;
    $("modal-confirm").focus();
    const done = (ok) => { $("modal-confirm").onclick = $("m-cancel").onclick = null; resolve(ok); };
    $("modal-confirm").onclick = () => done(true);
    $("m-cancel").onclick = () => { $("modal").hidden = true; done(false); };
  });
}
let runId = 0, stuckTimer = null;
function progress(index) {
  $("m-steps").hidden = false;
  $("modal-confirm").hidden = true; $("m-cancel").hidden = true;
  [...$("m-steps").children].forEach((li, i) => { li.className = i < index ? "done" : i === index ? "active" : ""; });
  // If a step takes too long (a wallet app that never answers, a suspended phone tab), give the person a way out.
  clearTimeout(stuckTimer);
  stuckTimer = setTimeout(() => {
    $("m-result").className = "";
    $("m-result").textContent = "Still waiting. If your wallet is open, approve or reject there. If nothing appears, close this, choose Disconnect in the wallet menu, connect again and retry. Anything that already went through will show after a refresh.";
    $("m-cancel").hidden = false; $("m-cancel").textContent = "Close";
    $("m-cancel").onclick = () => { $("modal").hidden = true; runId++; };
  }, 30000);
}
function finish(html, ok = true) {
  clearTimeout(stuckTimer);
  [...$("m-steps").children].forEach((li) => { if (li.className === "active") li.className = ok ? "done" : "fail"; if (ok && !li.className) li.className = "done"; });
  $("m-result").innerHTML = html; $("m-result").className = ok ? "" : "err";
  $("m-cancel").hidden = false; $("m-cancel").textContent = "Close";
  $("m-cancel").onclick = () => ($("modal").hidden = true);
}
// Runs an action through the dialog. `run(step)` calls step(i) as it moves on and returns the success message.
async function act(spec, run) {
  if (!(await dialog(spec))) return;
  const my = ++runId;
  const step = (i) => { if (my === runId) progress(i); };
  try { const html = await run(step); if (my === runId) finish(html); }
  catch (e) { if (my === runId) finish(explain(e), false); }
}
async function feeFor(call) {
  try {
    const [gas, price] = await Promise.all([pub.estimateContractGas({ ...call, account }), pub.getGasPrice()]);
    return `about ${eth(gas * price)}, paid to the network`;
  } catch { return "a small network fee, paid to the network"; }
}
const FREE = "Free for you. The Imshubs server pays it";
const NOFEE = "None";

// ---------- wallet ----------
async function qrProvider() {
  if (!cfg.walletConnectProjectId) return null;
  const { EthereumProvider } = await import("./vendor/walletconnect.js");
  const wc = await EthereumProvider.init({
    projectId: cfg.walletConnectProjectId, chains: [cfg.chainId], showQrModal: true, rpcMap: { [cfg.chainId]: cfg.rpc },
    metadata: { name: "Imshubs", description: "The trust layer for commerce", url: location.origin, icons: [] },
  });
  if (!wc.session) await wc.connect();
  return wc;
}

async function connect(forceQr = false) {
  provider = forceQr || !window.ethereum ? await qrProvider() : window.ethereum;
  if (!provider) {
    $("banner").hidden = false;
    $("banner").innerHTML = "No wallet found in this browser. Install the MetaMask extension and reload, or open this page in a wallet app's browser on your phone.";
    return;
  }
  const [addr] = await provider.request({ method: "eth_requestAccounts" });
  if (provider === window.ethereum) {
    try { await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0xaa36a7" }] }); }
    catch (e) {
      if (e.code === 4902) await provider.request({ method: "wallet_addEthereumChain", params: [{ chainId: "0xaa36a7", chainName: "Sepolia", nativeCurrency: { name: "Sepolia ETH", symbol: "ETH", decimals: 18 }, rpcUrls: [cfg.rpc], blockExplorerUrls: ["https://sepolia.etherscan.io"] }] });
      else throw e;
    }
  }
  account = getAddress(addr);
  wallet = createWalletClient({ account, chain: sepolia, transport: custom(provider) });
  try { localStorage.setItem("imshubs.connected", provider === window.ethereum ? "injected" : "qr"); } catch {}
  provider.on?.("accountsChanged", () => location.reload());
  provider.on?.("disconnect", () => disconnect());
  const bal = await pub.getBalance({ address: account });
  $("wm-bal").textContent = `${eth(bal)} on Sepolia`;
  $("banner").hidden = bal > parseEther("0.002");
  $("banner").innerHTML = `Your wallet has ${eth(bal)}. Get free test ETH from <a href="https://cloud.google.com/application/web3/faucet/ethereum/sepolia" target="_blank" rel="noopener">Google's Sepolia faucet</a> or <a href="https://www.alchemy.com/faucets/ethereum-sepolia" target="_blank" rel="noopener">Alchemy's</a>, then come back.`;
  await renderAccount();
  renderWallet();
  await renderDeals();
}

// A WalletConnect session the wallet no longer knows about makes every request hang. Clearing it forces a fresh pairing.
const purgeWalletConnect = () => {
  try { Object.keys(localStorage).filter((k) => /^(wc@2|WALLETCONNECT|@w3m|W3M|@appkit)/i.test(k)).forEach((k) => localStorage.removeItem(k)); } catch {}
};
async function disconnect() {
  try { if (provider && provider !== window.ethereum) await Promise.race([provider.disconnect?.(), new Promise((r) => setTimeout(r, 3000))]); } catch {}
  if (provider !== window.ethereum) purgeWalletConnect();
  try { if (provider === window.ethereum) await provider.request({ method: "wallet_revokePermissions", params: [{ eth_accounts: {} }] }); } catch {}
  try { localStorage.removeItem("imshubs.connected"); } catch {}
  provider = wallet = account = myName = null;
  $("wallet-menu").hidden = true; $("banner").hidden = true;
  renderWallet(); renderAccount(); renderDeals();
  setStatus("Wallet disconnected.");
}

function renderWallet() {
  const b = $("connect");
  if (!account) { b.textContent = "Connect wallet"; b.className = ""; return; }
  b.textContent = myName || short(account); b.className = "alt";
  $("wm-name").textContent = myName || "No name yet";
  $("wm-addr").textContent = account;
  $("wm-scan").href = scan("address", account);
}
$("connect").onclick = (e) => {
  if (account) { $("wallet-menu").hidden = !$("wallet-menu").hidden; return; }
  busy(e.target, () => connect(false));
};
$("wm-copy").onclick = async () => { try { await navigator.clipboard.writeText(account); setStatus("Address copied."); } catch { setStatus(account); } $("wallet-menu").hidden = true; };
$("wm-disconnect").onclick = () => disconnect();
document.addEventListener("click", (e) => { if (!e.target.closest(".wallet")) $("wallet-menu").hidden = true; });
if (cfg.walletConnectProjectId) {
  $("qr-connect").hidden = false;
  $("qr-connect").onclick = (e) => { e.preventDefault(); busy(null, () => connect(true)); };
}

// ---------- identity and reputation ----------
async function resolveIdentity(input) {
  const value = input.trim();
  if (isAddress(value)) return { address: getAddress(value), name: null };
  const name = normalize(value.includes(".") ? value : `${value}.${cfg.ensParent}`);
  const [text, addr] = await Promise.all([
    pub.getEnsText({ name, key: "imshubs.address" }).catch((e) => { console.warn("ENS text lookup failed", name, e?.shortMessage || e?.message); return null; }),
    pub.getEnsAddress({ name }).catch((e) => { console.warn("ENS address lookup failed", name, e?.shortMessage || e?.message); return null; }),
  ]);
  const address = text || addr;
  if (!address) throw new Error(`${name} does not resolve to an address`);
  return { address: getAddress(address), name };
}
const readScore = (address) => Promise.all([
  pub.readContract({ address: cfg.reputation, abi: repAbi, functionName: "getReputation", args: [address] }),
  pub.readContract({ address: cfg.reputation, abi: repAbi, functionName: "getOutcomeCount", args: [address] }),
]);

// Outcome history from ReputationUpdated events. Looks back in windows so public RPC limits are respected.
const platformNames = {};
async function history(address, max = 8) {
  const latest = await pub.getBlockNumber({ cacheTime: 0 });
  const floor = cfg.historyFromBlock ? BigInt(cfg.historyFromBlock) : (latest > 150000n ? latest - 150000n : 0n);
  let logs = [];
  try {
    logs = await pub.getLogs({ address: cfg.reputation, event: repEvent, args: { user: address }, fromBlock: floor, toBlock: "latest" });
  } catch {
    for (let to = latest; to > floor && logs.length < max; to -= 10000n) {
      const from = to - 9999n > floor ? to - 9999n : floor;
      const part = await pub.getLogs({ address: cfg.reputation, event: repEvent, args: { user: address }, fromBlock: from, toBlock: to }).catch(() => []);
      logs = part.concat(logs);
    }
  }
  logs = logs.slice(-max).reverse();
  return Promise.all(logs.map(async (l) => {
    const p = l.args.platform;
    platformNames[p] ??= pub.readContract({ address: cfg.reputation, abi: repAbi, functionName: "platformName", args: [p] }).catch(() => short(p));
    const [block, platform] = await Promise.all([pub.getBlock({ blockNumber: l.blockNumber }).catch(() => null), platformNames[p]]);
    return { delta: Number(l.args.delta), score: l.args.newScore, platform, time: block ? new Date(Number(block.timestamp) * 1000) : null, tx: l.transactionHash };
  }));
}
const label = (d) => (d === 10 ? "Deal completed" : d === 5 ? "Won a dispute" : d === -20 ? "Lost a dispute" : d > 0 ? "Positive outcome" : "Negative outcome");
function timeline(items) {
  if (!items.length) return `<p class="hint">No outcomes yet. A score grows as deals settle.</p>`;
  return `<ul class="timeline">${items.map((h) => `<li><span class="delta ${h.delta >= 0 ? "up" : "down"}">${h.delta > 0 ? "+" : ""}${h.delta}</span>
    <div>${esc(label(h.delta))}<small>${esc(h.platform)}${h.time ? ` · ${esc(h.time.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }))}` : ""}</small></div>
    <a href="${scan("tx", esc(h.tx))}" target="_blank" rel="noopener" title="View on Etherscan">score ${esc(h.score)}</a></li>`).join("")}</ul>`;
}
const skeleton = () => `<div class="card profile"><div class="profile-top"><div class="avatar lg skel"></div><div class="grow"><div class="skel skel-line w40"></div><div class="skel skel-line w60"></div></div><div class="skel skel-big"></div></div><div class="profile-body"><div><div class="skel skel-line"></div><div class="skel skel-line w60"></div><div class="skel skel-line"></div></div><div><div class="skel skel-line"></div><div class="skel skel-line w40"></div></div></div></div>`;

async function trustCard(input) {
  const { address, name } = await resolveIdentity(input);
  const t = (key) => (name ? pub.getEnsText({ name, key }).catch(() => null) : null);
  const [[score, count], context, role, repContract, hasProfile, hist] = await Promise.all([
    readScore(address), t("agent-context"), t("imshubs.role"), t("imshubs.reputation-contract"),
    pub.readContract({ address: cfg.profile, abi: profileAbi, functionName: "hasProfile", args: [address] }),
    history(address).catch(() => null),
  ]);
  let username = null;
  if (hasProfile) username = (await pub.readContract({ address: cfg.profile, abi: profileAbi, functionName: "getProfile", args: [address] })).username;
  const linked = name && username && name.split(".")[0] === username;
  const title = name || username || short(address);
  return `<div class="card profile">
    <div class="profile-top">${avatarHtml(address, title, true)}
      <div class="grow"><h3>${esc(title)}</h3><span class="mono">${esc(address)}</span>
        <div class="chips">${role ? `<span class="chip">${esc(role)}</span>` : ""}${linked ? '<span class="chip good">profile matches ENS name</span>' : ""}${hasProfile ? '<span class="chip">on-chain profile</span>' : '<span class="chip">no profile</span>'}</div></div>
      <div class="bigscore"><div class="score">${esc(score)}</div><small>portable reputation</small><small>${esc(count)} recorded ${Number(count) === 1 ? "outcome" : "outcomes"}</small></div></div>
    <div class="profile-body">
      <div><h4>Reputation history</h4>${hist ? timeline(hist) : '<p class="hint">History could not be loaded from the network right now.</p>'}</div>
      <div><h4>Identity records</h4><dl>
        <dt>ENS name</dt><dd>${esc(name || "none")}</dd>
        <dt>Profile</dt><dd>${esc(username || "none")}</dd>
        ${context ? `<dt>Agent context</dt><dd>${esc(context)}</dd>` : ""}
        ${repContract ? `<dt>Reputation contract</dt><dd class="mono"><a href="${scan("address", esc(repContract))}" target="_blank" rel="noopener">${esc(short(repContract))}</a></dd>` : ""}
        <dt>Explorer</dt><dd><a href="${scan("address", esc(address))}" target="_blank" rel="noopener">View wallet on Etherscan</a></dd></dl></div>
    </div></div>`;
}

async function showProfile(input) {
  $("card").innerHTML = skeleton();
  $("card").scrollIntoView({ behavior: "smooth", block: "start" });
  $("card").innerHTML = await trustCard(input);
}

// ---------- discover ----------
const stats = { members: 0, outcomes: 0n };
function memberCard(name, into) {
  const el = document.createElement("div");
  el.className = "card member";
  el.innerHTML = `<div class="who"><div class="avatar skel">.</div><div><strong>${esc(name)}</strong><div class="skel skel-line w60"></div></div></div><div class="skel skel-big"></div>`;
  into.append(el);
  resolveIdentity(name).then(async ({ address }) => {
    const [score, count] = await readScore(address);
    if (into === $("directory")) {
      stats.outcomes += count; $("st-outcomes").textContent = stats.outcomes.toString();
      if ($("hero-card").hidden) heroCard(name, address, score, count);
    }
    el.innerHTML = `<div class="who">${avatarHtml(address, name)}<div><strong>${esc(name)}</strong><small>${esc(short(address))}</small></div></div>
      <div class="metric"><b class="score">${esc(score)}</b><span>${esc(count)} ${Number(count) === 1 ? "outcome" : "outcomes"}</span></div>
      <div class="actions" style="margin-top:0"><button class="alt">View profile</button></div>`;
    el.onclick = () => { $("q").value = name; busy(null, () => showProfile(name)); };
  }).catch(() => { el.innerHTML = `<div class="who"><div class="avatar">${esc(name[0])}</div><div><strong>${esc(name)}</strong><small class="bad">could not resolve</small></div></div>`; });
}

// The hero shows one real member exactly as any platform would read them: live from the chain.
async function heroCard(name, address, score, count) {
  const role = await pub.getEnsText({ name, key: "imshubs.role" }).catch(() => null);
  $("hero-card").innerHTML = `<div class="cap"><span>How any platform sees a member</span><i>live</i></div>
    <div class="who">${avatarHtml(address, name, true)}<div><strong>${esc(name)}</strong><small>${esc(short(address))}</small></div></div>
    <div class="metric" style="margin-top:.8rem"><b class="score">${esc(score)}</b><span>portable reputation</span></div>
    <dl><dt>Outcomes</dt><dd>${esc(count)} recorded on-chain</dd>${role ? `<dt>Role</dt><dd>${esc(role)}</dd>` : ""}<dt>Read from</dt><dd>ENS + Reputation contract, Sepolia</dd></dl>`;
  $("hero-card").hidden = false;
  $("hero-card").onclick = () => { $("q").value = name; busy(null, () => showProfile(name)); };
  $("hero-card").style.cursor = "pointer";
}

// Each address gets its own pattern, the same on every page and every platform: no upload, no photo.
function avatarHtml(address, fallback = "?", lg = false) {
  const a = String(address || "").toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(a)) return `<div class="avatar${lg ? " lg" : ""}">${esc(String(fallback)[0] || "?")}</div>`;
  const h = a.slice(2), n = (i) => parseInt(h.slice(i, i + 2), 16);
  const h1 = Math.round(n(0) / 255 * 360), h2 = (h1 + 40 + Math.round(n(2) / 255 * 120)) % 360;
  let cells = "";
  for (let y = 0; y < 5; y++) for (let x = 0; x < 3; x++) {
    if (n(4 + (y * 3 + x) * 2) % 2) {
      cells += `<rect x="${x}" y="${y}" width="1" height="1"/>`;
      if (x < 2) cells += `<rect x="${4 - x}" y="${y}" width="1" height="1"/>`;
    }
  }
  return `<div class="avatar idn${lg ? " lg" : ""}" style="background:linear-gradient(135deg,hsl(${h1} 70% 55%),hsl(${h2} 70% 45%))" aria-hidden="true"><svg viewBox="-1 -1 7 7" fill="rgba(255,255,255,.85)" shape-rendering="crispEdges">${cells}</svg></div>`;
}

// Address to verified member name, for deal cards. A name is shown only if its ENS record points back to the address.
const nameCache = new Map();
async function nameFor(address) {
  const key = String(address).toLowerCase();
  if (nameCache.has(key)) return nameCache.get(key);
  const job = (async () => {
    const listed = cfg.workerUrl ? await api("/names").then((r) => r.names).catch(() => []) : [];
    let name = listed.find((x) => String(x.address).toLowerCase() === key)?.name;
    if (!name) {
      for (const seed of cfg.seeds) {
        try { if ((await resolveIdentity(seed)).address.toLowerCase() === key) { name = seed; break; } } catch {}
      }
    }
    if (!name) return null;
    try { return (await resolveIdentity(name)).address.toLowerCase() === key ? name : null; } catch { return null; }
  })();
  nameCache.set(key, job);
  return job;
}

async function allNames() {
  const claimed = cfg.workerUrl ? await api("/names").then((r) => r.names.map((n) => n.name)).catch(() => []) : [];
  return [...new Set([...cfg.seeds, ...claimed])];
}

async function searchMembers(text) {
  const needle = text.trim().toLowerCase().replace(/\.imshubs\.eth$/, "");
  const names = (await allNames()).filter((n) => n.toLowerCase().includes(needle));
  const box = $("card");
  box.innerHTML = "";
  if (!names.length) { box.innerHTML = `<div class="card"><p class="hint" style="margin:0">No member name contains "${esc(needle)}". Try another spelling, or paste a full ENS name or a 0x address.</p></div>`; return; }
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
    if (looksExact(q)) await showProfile(q);
    else await searchMembers(q);
  });
};
let typing;
$("q").oninput = () => {
  clearTimeout(typing);
  const v = $("q").value;
  if (v.trim().length < 2 || looksExact(v)) return;
  typing = setTimeout(() => busy(null, () => searchMembers(v)), 300);
};

async function renderLiveBar() {
  const bar = $("livebar"); if (!bar) return;
  const ext = (label, addr) => `<a href="${scan("address", esc(addr))}" target="_blank" rel="noopener">${label} ↗</a>`;
  const base = `<span><span class="dot"></span>Live on Sepolia</span> ${ext("Profile", cfg.profile)} ${ext("Reputation", cfg.reputation)} ${ext("Escrow", cfg.escrow)}`;
  bar.innerHTML = base;
  try {
    const [next, bal] = await Promise.all([
      pub.readContract({ address: cfg.escrow, abi: escrowAbi, functionName: "nextEscrowId" }),
      pub.getBalance({ address: cfg.escrow }),
    ]);
    const opened = Number(next) - 1;
    bar.innerHTML = base + ` <span><b>${opened}</b> ${opened === 1 ? "deal" : "deals"} opened</span> <span><b>${eth(bal)}</b> held by the escrow contract</span>`;
  } catch { /* keep the links if the read fails */ }
}

async function renderDirectory() {
  renderLiveBar();
  const box = $("directory");
  box.innerHTML = "";
  const names = await allNames();
  stats.members = names.length; stats.outcomes = 0n;
  $("st-members").textContent = String(names.length);
  $("st-outcomes").textContent = names.length ? "0" : "-";
  if (!names.length) { box.innerHTML = `<p class="hint">No members yet. Be the first: create a profile.</p>`; return; }
  names.forEach((n) => memberCard(n, box));
}

// ---------- account ----------
async function renderAccount() {
  const steps = (s) => {
    const items = [["Connect wallet", "Sign in with your own wallet"], ["Create profile", "Username on-chain"], ["Claim ENS name", "you.imshubs.eth"]];
    $("acct-steps").innerHTML = items.map(([t, d], i) => `<div class="${i < s ? "done" : i === s ? "now" : ""}"><b>${i < s ? "Done: " : ""}${t}</b>${d}</div>`).join("");
  };
  $("my-history").innerHTML = "";
  if (!account) {
    steps(0); $("signup").hidden = true; $("claim").hidden = true;
    $("acct-state").innerHTML = `<div class="panel"><h3>Connect your wallet to begin</h3><p class="hint">Imshubs never holds your keys or your funds. You sign every step in your own wallet.</p><button id="acct-connect">Connect wallet</button></div>`;
    $("acct-connect").onclick = (e) => busy(e.target, () => connect(false));
    return;
  }
  const has = await pub.readContract({ address: cfg.profile, abi: profileAbi, functionName: "hasProfile", args: [account] });
  $("signup").hidden = has;
  if (!has) { steps(1); $("claim").hidden = true; $("acct-state").innerHTML = `<p class="hint">Wallet ${esc(short(account))} has no profile yet.</p>`; return; }
  const p = await pub.readContract({ address: cfg.profile, abi: profileAbi, functionName: "getProfile", args: [account] });
  const name = `${p.username}.${cfg.ensParent}`;
  const claimed = await pub.getEnsText({ name, key: "imshubs.address" }).catch(() => null);
  myName = claimed ? name : null; renderWallet();
  steps(claimed ? 3 : 2);
  $("claim").hidden = !!claimed;
  const [score, count] = await readScore(account);
  $("acct-state").innerHTML = `<div class="card"><div class="who">${avatarHtml(account, p.username, true)}<div><strong>${esc(p.username)}</strong><small>${claimed ? `ENS name <b>${esc(name)}</b> is live` : "ENS name not claimed yet"}</small></div>
    <div class="bigscore" style="margin-left:auto"><div class="score">${esc(score)}</div><small>${esc(count)} outcomes</small></div></div></div>`;
  history(account).then((h) => ($("my-history").innerHTML = `<div class="panel"><h3>Your reputation history</h3>${timeline(h)}</div>`)).catch(() => {});
}

$("cta-start").onclick = () => { showTab("account"); if (!account) busy(null, () => connect(false)); };

$("signup").onsubmit = (e) => { e.preventDefault(); busy(e.submitter, async () => {
  needWallet();
  const username = $("username").value.trim().toLowerCase();
  if (!/^[a-z0-9-]{3,32}$/.test(username)) throw new Error("Use 3 to 32 lowercase letters, digits or hyphens");
  const call = { address: cfg.profile, abi: profileAbi, functionName: "createProfile", args: [username, `ens://${username}.${cfg.ensParent}`] };
  await act({
    title: "Create your profile",
    what: `Records the username <b>${esc(username)}</b> against your wallet on the Profile contract. Usernames are unique and first come, first served.`,
    rows: [["You sign", "A transaction from your wallet"], ["Network fee", await feeFor(call)], ["Imshubs fee", NOFEE], ["Funds moved", "None"]],
    steps: ["Confirm in your wallet", "Waiting for Sepolia to confirm", "Profile created"],
  }, async (step) => {
    step(0); const hash = await wallet.writeContract(call);
    step(1); await pub.waitForTransactionReceipt({ hash });
    step(2); await renderAccount();
    return `Profile <b>${esc(username)}</b> created. Next, claim your ENS name. ${txLink(hash)}`;
  });
}); };

async function post(path, body) {
  if (!cfg.workerUrl) throw new Error("Server address is not configured yet");
  const res = await fetch(cfg.workerUrl + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}
async function api(path) {
  const res = await fetch(cfg.workerUrl + path);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

$("claim-btn").onclick = (e) => busy(e.target, async () => {
  needWallet();
  const p = await pub.readContract({ address: cfg.profile, abi: profileAbi, functionName: "getProfile", args: [account] });
  const body = { username: p.username, address: account };
  await act({
    title: "Claim your ENS name",
    what: `Issues <b>${esc(p.username)}.${esc(cfg.ensParent)}</b> and writes its records on Sepolia: your wallet, your role, an agent description and the Imshubs contract addresses.`,
    rows: [["You sign", "A message only. No transaction"], ["Network fee", FREE], ["Imshubs fee", NOFEE], ["Control", "The name points to your wallet. It gives no one access to your funds"]],
    steps: ["Sign the message in your wallet", "Writing your ENS records on Sepolia", "Name live"],
  }, async (step) => {
    // On a phone the page is suspended while the wallet app is open, so the reply can be lost even though the
    // claim went through. Watch the chain too: once the name points to this wallet, the claim is done.
    const full = `${p.username}.${cfg.ensParent}`;
    const live = async () => { try { return (await resolveIdentity(full)).address.toLowerCase() === account.toLowerCase(); } catch { return false; } };
    let stop = () => {}, seen = null;
    if (!(await live())) {
      seen = new Promise((resolve) => {
        const check = async () => { if (await live()) resolve({ name: full, tx: null }); };
        const iv = setInterval(check, 4000), vis = () => { if (!document.hidden) check(); };
        document.addEventListener("visibilitychange", vis);
        stop = () => { clearInterval(iv); document.removeEventListener("visibilitychange", vis); };
      });
    }
    step(0);
    const normal = (async () => {
      body.signature = await wallet.signMessage({ message: claimMessage(body) });
      step(1); return await post("/claim", body);
    })();
    normal.catch(() => {});
    let r;
    try { r = seen ? await Promise.race([normal, seen]) : await normal; } finally { stop(); }
    step(2); await renderAccount(); renderDirectory();
    return `You now own <b>${esc(r.name)}</b>.${r.tx ? " " + txLink(r.tx) : ""}`;
  });
});

// Live check of the seller field: shows who the name really points to before the buyer opens a deal.
let sellerTimer = null, sellerSeq = 0;
async function checkSeller() {
  const box = $("d-seller-check"), raw = $("d-seller").value.trim(), seq = ++sellerSeq;
  const show = (cls, html) => { if (seq === sellerSeq) { box.className = `seller-check ${cls}`; box.innerHTML = html; } };
  if (!raw) return show("", "");
  show("", `<span class="muted">Checking this seller...</span>`);
  try {
    const { address, name } = await resolveIdentity(raw);
    const [[score, count], has] = await Promise.all([
      readScore(address),
      pub.readContract({ address: cfg.profile, abi: profileAbi, functionName: "hasProfile", args: [address] }),
    ]);
    const record = name ? await pub.getEnsText({ name, key: "imshubs.address" }).catch(() => null) : null;
    const username = has ? (await pub.readContract({ address: cfg.profile, abi: profileAbi, functionName: "getProfile", args: [address] })).username : "";
    const stats = `Score <b>${esc(score)}</b> from ${esc(count)} outcomes`;
    if (name && record && getAddress(record) === address && username && name.split(".")[0] === username) {
      show("good", `<b>Verified member.</b> ${esc(name)} belongs to wallet <code>${esc(short(address))}</code>. ${stats}.`);
    } else if (name) {
      show("warn", `<b>Not verified.</b> ${esc(name)} points to <code>${esc(short(address))}</code>, but it is not a matching Imshubs member record. ${stats}. Check with the seller before you send money.`);
    } else {
      show(has ? "good" : "warn", has ? `Wallet <code>${esc(short(address))}</code> has the Imshubs profile <b>${esc(username)}</b>. ${stats}.` : `Wallet <code>${esc(short(address))}</code> has no Imshubs profile yet. ${stats}.`);
    }
  } catch {
    show("bad", `<b>No member found</b> for "${esc(raw)}". Check the spelling, or paste the seller's wallet address.`);
  }
}
$("d-seller").addEventListener("input", () => { clearTimeout(sellerTimer); sellerTimer = setTimeout(checkSeller, 450); });

// ---------- deals ----------
$("newdeal").onsubmit = (e) => { e.preventDefault(); busy(e.submitter, async () => {
  needWallet();
  const sellerInput = $("d-seller").value;
  const { address: seller, name } = await resolveIdentity(sellerInput);
  const terms = { item: $("d-item").value.trim(), quantity: Number($("d-qty").value), maxDays: Number($("d-days").value) };
  const amountWei = parseEther($("d-amt").value || "0").toString();
  const body = { buyer: account, seller, amountWei, terms };
  const [score, count] = await readScore(seller);
  await act({
    title: "Open a deal",
    what: "Asks the Imshubs platform to open an escrow for these terms. Nothing is paid yet: you fund it in the next step.",
    rows: [["Seller", `${esc(name || short(seller))} · score <b>${esc(score)}</b> from ${esc(count)} outcomes`], ["Terms", `${esc(terms.quantity)} x ${esc(terms.item)} within ${esc(terms.maxDays)} days`], ["Amount", eth(amountWei)],
      ["You sign", "A message only. No transaction"], ["Network fee", FREE], ["Imshubs fee", NOFEE]],
    steps: ["Sign the deal request in your wallet", "Opening the escrow on Sepolia", "Deal open"],
  }, async (step) => {
    step(0); body.signature = await wallet.signMessage({ message: dealMessage(body) });
    step(1); const r = await post("/deal", body);
    step(2); await renderDeals();
    return `Deal #${esc(r.id)} is open. Fund it from Your deals. ${txLink(r.tx)}`;
  });
}); };

const STAGES = ["Opened", "Funded", "Delivered", "Settled"];
function track(d) {
  const reached = d.state === "Created" ? 1 : d.state === "Funded" ? (d.delivery ? 3 : 2) : 4;
  const bad = d.state === "Cancelled";
  return `<ol class="track">${STAGES.map((s, i) => `<li class="${i < reached ? (bad && i === 3 ? "bad" : "done") : ""}">${i === 3 && d.state === "Disputed" ? "In dispute" : s}</li>`).join("")}</ol>`;
}

let dealSig = "", dealsRefreshing = false;
async function renderDeals(quiet = false) {
  const live = $("deal-list");
  if (!quiet) { dealSig = await buildDeals(live, false); stampLive(); return; }
  if (dealsRefreshing || !account || !$("modal").hidden || $("deals").hidden || document.hidden) return;
  dealsRefreshing = true;
  try {
    const tmp = document.createElement("div");
    const sig = await buildDeals(tmp, true);
    if (sig !== dealSig) { dealSig = sig; live.replaceChildren(...tmp.childNodes); }
    stampLive();
  } catch { /* a missed refresh is fine; the next one will try again */ }
  finally { dealsRefreshing = false; }
}
function stampLive() {
  const t = $("deals-live"); if (!t) return;
  t.querySelector("span").textContent = `Live · ${new Date().toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`;
}
setInterval(() => renderDeals(true), 12000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) renderDeals(true); });

async function buildDeals(box, quiet) {
  if (!account) { box.innerHTML = `<div class="card"><p class="hint" style="margin:0">Connect your wallet to see your deals.</p></div>`; return "none"; }
  if (!cfg.workerUrl) { box.innerHTML = "<p class='hint'>Server not configured.</p>"; return "none"; }
  if (!quiet) box.innerHTML = `<div class="card"><div class="skel skel-line w40"></div><div class="skel skel-line"></div><div class="skel skel-line w60"></div></div>`;
  const sig = [];
  const { ids } = await api(`/deals/${account}`);
  const pending = await pub.readContract({ address: cfg.escrow, abi: escrowAbi, functionName: "pendingWithdrawals", args: [account] });
  // The contract checks deadlines against the chain's clock, so the app uses the same one.
  const chainNow = Number((await pub.getBlock({ blockTag: "latest" }).catch(() => ({ timestamp: BigInt(Math.floor(Date.now() / 1000)) }))).timestamp);
  box.innerHTML = "";
  sig.push(String(pending), ids.join(","));
  if (pending > 0n) {
    const w = document.createElement("div");
    w.className = "card";
    w.innerHTML = `<b>${eth(pending)}</b> is waiting for you in the escrow contract.<div class="actions"><button>Withdraw</button></div>`;
    w.querySelector("button").onclick = (e) => busy(e.target, async () => {
      const call = { address: cfg.escrow, abi: escrowAbi, functionName: "withdraw" };
      await act({ title: "Withdraw", what: "Sends the balance the escrow contract holds for you to your wallet.",
        rows: [["Amount", eth(pending)], ["You sign", "A transaction from your wallet"], ["Network fee", await feeFor(call)], ["Imshubs fee", NOFEE]],
        steps: ["Confirm in your wallet", "Waiting for Sepolia to confirm", "Withdrawn"] },
      async (step) => { step(0); const h = await wallet.writeContract(call); step(1); await pub.waitForTransactionReceipt({ hash: h }); step(2); await renderDeals(); return `Withdrawn. ${txLink(h)}`; });
    });
    box.append(w);
  }
  if (!ids.length) { box.insertAdjacentHTML("beforeend", `<div class="card"><p class="hint" style="margin:0">No deals yet. Start one above.</p></div>`); return sig.join("|"); }
  for (const id of ids.slice().reverse()) {
    const d = await api(`/deal/${id}`);
    const isBuyer = d.buyer === account, isSeller = d.seller === account;
    const rec = evaluateDelivery(d.terms, d.delivery);
    const chain = await pub.readContract({ address: cfg.escrow, abi: escrowAbi, functionName: "getDeal", args: [BigInt(id)] }).catch(() => null);
    const nowSec = chainNow;
    const when = (t) => new Date(Number(t) * 1000).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    const relDeadline = chain ? Number(chain.releaseDeadline) : 0, disDeadline = chain ? Number(chain.disputeDeadline) : 0;
    sig.push(`${id}:${d.state}:${JSON.stringify(d.delivery || null)}:${nowSec > relDeadline}:${nowSec > disDeadline}`);
    const other = isBuyer ? d.seller : d.buyer;
    const otherName = await nameFor(other).catch(() => null);
    const el = document.createElement("div");
    el.className = "card";
    el.dataset.role = isBuyer ? "buyer" : "seller";
    el.innerHTML = `<div class="deal-head"><strong>Deal #${esc(id)}</strong> <span class="tag ${esc(d.state)}">${esc(d.state)}</span><small>${isBuyer ? "you are the buyer" : "you are the seller"}</small></div>
      ${track(d)}
      <dl><dt>Terms</dt><dd>${esc(d.terms.quantity)} x ${esc(d.terms.item)} within ${esc(d.terms.maxDays)} days</dd>
      <dt>Amount</dt><dd>${eth(d.amount)}</dd>
      <dt>${isBuyer ? "Seller" : "Buyer"}</dt><dd><span class="party">${avatarHtml(other, otherName || "?")}${otherName ? `<b>${esc(otherName)}</b><span class="chip good">ENS verified</span>` : `<span class="mono">${esc(short(other))}</span>`}</span></dd>
      ${d.state === "Funded" || d.state === "Disputed" ? `<dt>Held in escrow</dt><dd><b>${eth(d.amount)}</b> <a href="${scan("address", esc(cfg.escrow))}" target="_blank" rel="noopener">verify on Etherscan</a></dd>` : ""}
      <dt>Delivery</dt><dd>${d.delivery ? `${esc(d.delivery.quantity)} x ${esc(d.delivery.item)} in ${esc(d.delivery.days)} days` : "not submitted"}</dd></dl>
      ${d.state === "Funded" && d.delivery ? `<div class="agent"><b>Buyer agent check</b><dl style="margin-top:.4rem"><dt>Agent says</dt><dd><b class="${rec.action === "release" ? "ok" : "bad"}">${esc(rec.action)}</b>: ${esc(rec.reasons.join("; "))}</dd></dl><small class="hint">Transparent rules compare the delivery with the agreed terms. You make the final decision.</small></div>` : ""}
      ${d.state === "Funded" && relDeadline ? `<p class="hint" style="margin:.5rem 0 0">${isBuyer ? `Release or dispute before <b>${esc(when(relDeadline))}</b>. After that, if you have done neither, the seller can collect the payment.` : nowSec > relDeadline ? `The buyer did not release or dispute in time. You can collect your payment now.` : `If the buyer does nothing, you can collect the payment after <b>${esc(when(relDeadline))}</b>.`}</p>` : ""}
      ${d.state === "Disputed" && disDeadline ? `<p class="hint" style="margin:.5rem 0 0">${nowSec > disDeadline ? "The platform did not settle in time. Either of you can now claim an even split." : `The platform has until <b>${esc(when(disDeadline))}</b> to settle. If it does not, either of you can claim an even split.`}</p>` : ""}
      <div class="actions"></div>`;
    const actions = el.querySelector(".actions");
    const add = (labelText, cls, work) => { const b = document.createElement("button"); b.textContent = labelText; if (cls) b.className = cls; b.onclick = () => busy(b, async () => { await work(); }); actions.append(b); };
    const send = async (spec, call) => act({ ...spec, rows: [...spec.rows, ["You sign", "A transaction from your wallet"], ["Network fee", await feeFor(call)], ["Imshubs fee", NOFEE]], steps: ["Confirm in your wallet", "Waiting for Sepolia to confirm", spec.doneStep] },
      async (step) => { step(0); const h = await wallet.writeContract(call); step(1); await pub.waitForTransactionReceipt({ hash: h }); step(2); await renderDeals(); return `${spec.doneStep}. ${txLink(h)}`; });
    const escrowCall = (functionName, args, value) => ({ address: cfg.escrow, abi: escrowAbi, functionName, args, value });

    if (isBuyer && d.state === "Created") add(`Fund ${eth(d.amount)} into escrow`, "", () => send({
      title: "Fund the escrow", what: "Moves the deal amount from your wallet into the escrow contract. The contract holds it, not Imshubs, until you release or dispute.",
      rows: [["Amount moved", `<b>${eth(d.amount)}</b> into the escrow contract`]], doneStep: "Funded" }, escrowCall("fundEscrow", [BigInt(id)], BigInt(d.amount))));
    if (isBuyer && d.state === "Funded") {
      add("Release funds", rec.action === "release" && d.delivery ? "rec" : "alt", () => send({
        title: "Release funds to the seller", what: "Pays the seller from the escrow and records a completed deal. Both of you gain reputation (+10). This cannot be undone.",
        rows: [["Amount moved", `<b>${eth(d.amount)}</b> to the seller`]], doneStep: "Released" }, escrowCall("release", [BigInt(id)])));
      add("Dispute", rec.action === "dispute" && d.delivery ? "rec" : "alt", () => send({
        title: "Raise a dispute", what: "Freezes the funds and asks the platform to settle by the agreed rules. The winner gains reputation (+5) and the loser loses some (-20).",
        rows: [["Reason recorded", esc(d.delivery ? rec.reasons.join("; ") : "nothing was delivered")], ["Funds", "Stay in the escrow until settled"]], doneStep: "Dispute raised" },
        escrowCall("raiseDispute", [BigInt(id), (d.delivery ? rec.reasons.join("; ") : "nothing was delivered").slice(0, 200)])));
    }
    if (isSeller && d.state === "Funded") {
      const f = document.createElement("div");
      f.className = "deliver";
      f.innerHTML = `<div class="row"><label>Item delivered<input value="${esc(d.terms.item)}"></label><label>Quantity<input type="number" placeholder="${esc(d.terms.quantity)}"></label><label>Days taken<input type="number" placeholder="${esc(d.terms.maxDays)}"></label></div>`;
      el.insertBefore(f, actions);
      add("Submit delivery", "", async () => {
        const [i, q, dy] = f.querySelectorAll("input");
        const body = { id, delivery: { item: i.value, quantity: Number(q.value), days: Number(dy.value) } };
        await act({ title: "Submit your delivery", what: "Reports what you delivered. The buyer's agent compares it with the agreed terms and the buyer decides.",
          rows: [["Delivered", `${esc(body.delivery.quantity)} x ${esc(body.delivery.item)} in ${esc(body.delivery.days)} days`], ["You sign", "A message only. No transaction"], ["Network fee", "None"], ["Imshubs fee", NOFEE]],
          steps: ["Sign the delivery in your wallet", "Sending to the platform", "Delivery submitted"] },
        async (step) => { step(0); body.signature = await wallet.signMessage({ message: deliveryMessage(body) }); step(1); await post("/delivery", body); step(2); await renderDeals(); return "Delivery submitted. The buyer's agent will check it."; });
      });
    }
    if (isSeller && d.state === "Funded" && relDeadline && nowSec > relDeadline) add("Collect payment", "rec", () => send({
      title: "Collect your payment", what: "The buyer neither released nor disputed before the deadline, so the contract lets you collect. Both of you gain reputation (+10).",
      rows: [["Amount moved", `<b>${eth(d.amount)}</b> to you`]], doneStep: "Payment collected" }, escrowCall("claimAfterDeadline", [BigInt(id)])));
    if ((isBuyer || isSeller) && d.state === "Disputed" && disDeadline && nowSec > disDeadline) add("Claim even split", "alt", () => send({
      title: "Claim the even split", what: "The platform did not settle the dispute in time, so the contract splits the funds in half between you and the other side. Nobody's reputation changes.",
      rows: [["Funds", `<b>${eth(d.amount)}</b> split between buyer and seller`]], doneStep: "Split claimed" }, escrowCall("claimExpiredDispute", [BigInt(id)])));
    if (d.state === "Disputed") add("Ask the platform to settle", "", () => act({
      title: "Settle the dispute", what: "The platform applies the same published rules to the agreed terms and the delivery, then pays the winner from the escrow.",
      rows: [["You sign", "Nothing"], ["Network fee", FREE], ["Imshubs fee", NOFEE]], steps: ["Settling on Sepolia", "Settled"] },
    async (step) => { step(0); const r = await post("/resolve", { id }); step(1); await renderDeals(); return `Settled in favour of ${esc(short(r.winner))}: ${esc(r.reasons.join("; "))}. ${txLink(r.tx)}`; }));
    box.append(el);
  }
  return sig.join("|");
}

// ---------- developers ----------
function renderContracts() {
  const link = (a) => `<a class="mono" href="${scan("address", esc(a))}" target="_blank" rel="noopener">${esc(a)}</a>`;
  $("contracts").innerHTML = `<dt>Network</dt><dd>Sepolia (chain ${esc(cfg.chainId)})</dd>
    <dt>Reputation</dt><dd>${link(cfg.reputation)}</dd><dt>Profile</dt><dd>${link(cfg.profile)}</dd>
    <dt>Escrow</dt><dd>${link(cfg.escrow)}</dd><dt>ENS parent</dt><dd>${esc(cfg.ensParent)}</dd>`;
}

document.querySelectorAll("#deal-filter button").forEach((b) => (b.onclick = () => {
  document.querySelectorAll("#deal-filter button").forEach((x) => x.classList.toggle("on", x === b));
  $("deal-list").dataset.filter = b.dataset.f;
}));
$("deals-live").onclick = () => busy($("deals-live"), () => renderDeals(true));

// ---------- navigation ----------
function showTab(tab) {
  document.querySelectorAll("nav button").forEach((x) => x.classList.toggle("on", x.dataset.tab === tab));
  ["discover", "account", "deals", "build"].forEach((t) => ($(t).hidden = t !== tab));
  if (tab === "deals") setTimeout(() => renderDeals(true), 0);
  window.scrollTo({ top: 0 });
}
document.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = (e) => { e.preventDefault(); showTab(b.dataset.tab); }));
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("modal").hidden && !$("m-cancel").hidden) $("m-cancel").click(); });

renderDirectory();
renderContracts();
renderAccount();
renderDeals();
const q = new URLSearchParams(location.search).get("name");
if (q) { $("q").value = q; $("search").requestSubmit(); }
try { if (localStorage.getItem("imshubs.connected") === "injected" && window.ethereum) busy(null, () => connect(false)); } catch {}
