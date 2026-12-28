import {
  createWalletClient, custom, parseAbi, parseEther, formatEther, isAddress, getAddress, keccak256, toBytes, toHex, sepolia, normalize,
} from "./vendor/viem.js";
import { ESCROW_ABI, JURY_ABI, PROFILE_ABI, STATES } from "./abi.js";
import { eventOf, openChain } from "./chain.js";
import { LIMITS, canonicalDelivery, canonicalTerms, evaluateDelivery, termsProblem } from "./policy.js";
import { ADVISED_FEE_PERCENT, caseEvidence, feePercent } from "./jury.js";
import { REQUEST_LIFETIME_SECONDS, claimMessage, dealMessage } from "./messages.js";
import { contractReason } from "./errors.js";
import { PLATFORM_POLICY, canonicalPolicy } from "./platform-policy.js";
import { ENS_KEYS, USERNAME_HELP, isUsername } from "./rules.js";
import { TEMPLATES } from "./templates.js";
import { avatarHtml, esc, plural, scan, short, timeline, txLink } from "./view.js";

const cfg = await (await fetch("config.json", { cache: "no-store" })).json();
const $ = (id) => document.getElementById(id);
const eth = (wei) => `${Number(formatEther(BigInt(wei))).toLocaleString(undefined, { maximumFractionDigits: 6 })} ETH`;

const profileAbi = parseAbi(PROFILE_ABI), escrowAbi = parseAbi(ESCROW_ABI), juryAbi = parseAbi(JURY_ABI);
const { pub, findLogs, openRegistry } = openChain(cfg);
const { read: readReputation, standing: readStanding, history } = openRegistry(cfg.reputation);
const readEscrow = (functionName, args = []) => pub.readContract({ address: cfg.escrow, abi: escrowAbi, functionName, args });
const readProfile = (functionName, args) => pub.readContract({ address: cfg.profile, abi: profileAbi, functionName, args });
// Set only where a platform's arbiter is a jury (see docs/jury.md).
const juryAddress = cfg.jury ? getAddress(cfg.jury) : null;
const readJury = (functionName, args = []) => pub.readContract({ address: juryAddress, abi: juryAbi, functionName, args });
const jurorCount = juryAddress ? readJury("courtSettings").then((s) => Number(BigInt(`0x${s.slice(66, 130)}`))).catch(() => null) : null; // the second number in the settings
let provider = null, wallet = null, account = null, myName = null;

// ---------- messages ----------
function explain(e) {
  const raw = String(e?.shortMessage || e?.message || e);
  const code = e?.code ?? e?.cause?.code;
  const reason = contractReason(e);
  if (reason) return esc(reason);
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
const ensText = (name, key) => pub.getEnsText({ name, key }).catch((e) => { console.warn("ENS text lookup failed", name, e?.shortMessage || e?.message); return null; });

// Finds the wallet behind a name. ENS comes first. If ENS cannot answer for one of our own names,
// the Profile contract can, because it holds the same username.
async function resolveIdentity(input) {
  const value = input.trim();
  if (isAddress(value)) return { address: getAddress(value), name: null, viaEns: false };
  const name = normalize(value.includes(".") ? value : `${value}.${cfg.ensParent}`);
  const [record, addr] = await Promise.all([
    ensText(name, ENS_KEYS.address),
    pub.getEnsAddress({ name }).catch((e) => { console.warn("ENS address lookup failed", name, e?.shortMessage || e?.message); return null; }),
  ]);
  const found = record || addr;
  if (found) return { address: getAddress(found), name, viaEns: true };
  const suffix = `.${cfg.ensParent}`;
  const username = name.endsWith(suffix) ? name.slice(0, -suffix.length) : "";
  const owner = isUsername(username) ? await readProfile("ownerOfUsername", [username]) : null;
  if (owner && BigInt(owner) !== 0n) return { address: getAddress(owner), name, viaEns: false };
  throw new Error(`${name} does not belong to an Imshubs member`);
}
const usernameOf = async (address) => ((await readProfile("hasProfile", [address])) ? (await readProfile("getProfile", [address])).username : "");
const standingLine = ({ record, losses }) => `${record.completed} completed, ${losses} lost or not delivered, ${plural(record.counterparties, "partner")}`;

// What each outcome is worth comes from the contract.
const points = Promise.all(["COMPLETED_POINTS", "DISPUTE_WON_POINTS", "LOSS_POINTS"].map((f) => readReputation(f)))
  .then(([completed, won, loss]) => ({ completed, won, loss })).catch(() => null);

let STATEMENT_LIMIT = "";
readEscrow("MAX_STATEMENT_LENGTH").then((n) => (STATEMENT_LIMIT = Number(n))).catch(() => {});

const skeleton = () => `<div class="card profile"><div class="profile-top"><div class="avatar lg skel"></div><div class="grow"><div class="skel skel-line w40"></div><div class="skel skel-line w60"></div></div><div class="skel skel-big"></div></div><div class="profile-body"><div><div class="skel skel-line"></div><div class="skel skel-line w60"></div><div class="skel skel-line"></div></div><div><div class="skel skel-line"></div><div class="skel skel-line w40"></div></div></div></div>`;

const isDemo = (name) => cfg.demoMembers.includes(name);
const demoChip = (name) => (isDemo(name) ? '<span class="chip">demo account</span>' : "");

function recordTable({ record }) {
  const rows = [
    ["Completed deals", record.completed], ["Disputes won", record.disputesWon], ["Disputes lost", record.disputesLost],
    ["Not delivered", record.defaulted], ["Different partners", record.counterparties], ["Value completed", eth(record.value)],
  ];
  return `<dl class="record">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join("")}</dl>`;
}

async function trustCard(input) {
  const { address, name, viaEns } = await resolveIdentity(input);
  const t = (key) => (viaEns ? ensText(name, key) : null);
  const [standing, context, role, repContract, username, hist] = await Promise.all([
    readStanding(address), t(ENS_KEYS.about), t(ENS_KEYS.role), t(ENS_KEYS.reputation), usernameOf(address), history(address).catch(() => null),
  ]);
  const linked = viaEns && username && name.split(".")[0] === username;
  const title = name || username || short(address);
  return `<div class="card profile">
    <div class="profile-top">${avatarHtml(address, title, true)}
      <div class="grow"><h3>${esc(title)}</h3><span class="mono">${esc(address)}</span>
        <div class="chips">${role ? `<span class="chip">${esc(role)}</span>` : ""}${demoChip(name)}${linked ? '<span class="chip good">profile matches ENS name</span>' : ""}${username ? '<span class="chip">on-chain profile</span>' : '<span class="chip">no profile</span>'}</div></div>
      <div class="bigscore"><div class="score">${esc(standing.score)}</div><small>portable score</small><small>${esc(plural(standing.outcomes, "recorded outcome"))}</small></div></div>
    <div class="profile-body">
      <div><h4>Track record</h4>${recordTable(standing)}<h4>Recent outcomes</h4>${hist ? timeline(hist) : '<p class="hint">History could not be loaded from the network right now.</p>'}</div>
      <div><h4>Identity records</h4><dl>
        <dt>Name</dt><dd>${esc(name || "none")}${name && !viaEns ? " <small>(from the Profile contract)</small>" : ""}</dd>
        <dt>Profile</dt><dd>${esc(username || "none")}</dd>
        ${context ? `<dt>About</dt><dd>${esc(context)}</dd>` : ""}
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
const stats = { members: 0, outcomes: 0 };
let heroName = null; // the first demo account, so the example at the top is always the same one
function memberCard(name, into) {
  const el = document.createElement("div");
  el.className = "card member";
  el.innerHTML = `<div class="who"><div class="avatar skel">.</div><div><strong>${esc(name)}</strong><div class="skel skel-line w60"></div></div></div><div class="skel skel-big"></div>`;
  into.append(el);
  resolveIdentity(name).then(async ({ address }) => {
    const standing = await readStanding(address);
    if (into === $("directory")) {
      stats.outcomes += standing.outcomes; $("st-outcomes").textContent = stats.outcomes.toString();
      if (name === heroName) heroCard(name, address, standing);
    }
    el.innerHTML = `<div class="who">${avatarHtml(address, name)}<div><strong>${esc(name)}</strong><small>${esc(short(address))}</small>${demoChip(name)}</div></div>
      <div class="metric"><b class="score">${esc(standing.score)}</b><span>${esc(standingLine(standing))}</span></div>
      <div class="actions" style="margin-top:0"><button class="alt">View profile</button></div>`;
    el.onclick = () => { $("q").value = name; busy(null, () => showProfile(name)); };
  }).catch(() => { el.innerHTML = `<div class="who"><div class="avatar">${esc(name[0])}</div><div><strong>${esc(name)}</strong><small class="bad">could not resolve</small></div></div>`; });
}

// The hero shows one member exactly as any platform would read them: live from the chain.
function heroCard(name, address, standing) {
  $("hero-card").innerHTML = `<div class="cap"><span>What any platform reads</span><i>live</i></div>
    <div class="who">${avatarHtml(address, name, true)}<div><strong>${esc(name)}</strong><small>${esc(short(address))}</small>${demoChip(name)}</div></div>
    <div class="metric" style="margin-top:.8rem"><b class="score">${esc(standing.score)}</b><span>portable score</span></div>
    ${recordTable(standing)}`;
  $("hero-card").hidden = false;
  $("hero-card").onclick = () => { $("q").value = name; busy(null, () => showProfile(name)); };
  $("hero-card").style.cursor = "pointer";
}

// Wallet to member name, for deal cards. "verified" means the ENS record points back to the wallet.
const nameCache = new Map();
function nameFor(address) {
  const key = String(address).toLowerCase();
  if (!nameCache.has(key)) nameCache.set(key, (async () => {
    const username = await usernameOf(address);
    if (!username) return null;
    const name = `${username}.${cfg.ensParent}`;
    return { name, verified: String(await ensText(name, ENS_KEYS.address)).toLowerCase() === key };
  })().catch(() => null));
  return nameCache.get(key);
}

async function allNames() {
  const claimed = cfg.workerUrl ? await api("/names").then((r) => r.names.map((n) => n.name)).catch(() => []) : [];
  return [...new Set([...cfg.demoMembers, ...claimed])];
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
      readEscrow("nextEscrowId"),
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
  stats.members = names.length; stats.outcomes = 0;
  heroName = names[0] ?? null;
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
  const username = await usernameOf(account);
  $("signup").hidden = Boolean(username);
  if (!username) { steps(1); $("claim").hidden = true; $("acct-state").innerHTML = `<p class="hint">Wallet ${esc(short(account))} has no profile yet.</p>`; return; }
  const name = `${username}.${cfg.ensParent}`;
  const claimed = String(await ensText(name, ENS_KEYS.address)).toLowerCase() === account.toLowerCase();
  myName = name; renderWallet();
  steps(claimed ? 3 : 2);
  $("claim").hidden = claimed;
  const standing = await readStanding(account);
  $("acct-state").innerHTML = `<div class="card"><div class="who">${avatarHtml(account, username, true)}<div><strong>${esc(username)}</strong><small>${claimed ? `ENS name <b>${esc(name)}</b> is live` : "ENS name not claimed yet"}</small></div>
    <div class="bigscore" style="margin-left:auto"><div class="score">${esc(standing.score)}</div><small>portable score</small></div></div>${recordTable(standing)}</div>`;
  history(account).then((h) => ($("my-history").innerHTML = `<div class="panel"><h3>Your recent outcomes</h3>${timeline(h)}</div>`)).catch(() => {});
}

$("cta-start").onclick = () => { showTab("account"); if (!account) busy(null, () => connect(false)); };

$("signup").onsubmit = (e) => { e.preventDefault(); busy(e.submitter, async () => {
  needWallet();
  const username = $("username").value.trim().toLowerCase();
  if (!isUsername(username)) throw new Error(`Use ${USERNAME_HELP}`);
  const call = { address: cfg.profile, abi: profileAbi, functionName: "createProfile", args: [username, `ens://${username}.${cfg.ensParent}`] };
  await act({
    title: "Create your profile",
    what: `Records the username <b>${esc(username)}</b> against your wallet on the Profile contract. Usernames are unique and first come, first served.`,
    rows: [["You sign", "A transaction from your wallet"], ["Network fee", await feeFor(call)], ["Imshubs fee", NOFEE], ["Funds moved", "None"]],
    steps: ["Confirm in your wallet", "Waiting for Sepolia to confirm", "Profile created"],
  }, async (step) => {
    await pub.simulateContract({ ...call, account });
    step(0); const hash = await wallet.writeContract(call);
    step(1); await pub.waitForTransactionReceipt({ hash });
    step(2); await renderAccount();
    return `Profile <b>${esc(username)}</b> created. Next, claim your ENS name. ${txLink(hash)}`;
  });
}); };

// Every request signed for the server expires and works once.
const signedRequest = () => ({ expires: Math.floor(Date.now() / 1000) + REQUEST_LIFETIME_SECONDS, nonce: toHex(crypto.getRandomValues(new Uint8Array(16))) });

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
  const username = await usernameOf(account);
  const full = `${username}.${cfg.ensParent}`;
  const body = { username, address: account };
  await act({
    title: "Claim your ENS name",
    what: `Issues <b>${esc(full)}</b> and writes its records on Sepolia: your wallet, your role, an agent description and the Imshubs contract addresses.`,
    rows: [["You sign", "A message only. No transaction"], ["Network fee", FREE], ["Imshubs fee", NOFEE], ["Control", "The name points to your wallet. It gives no one access to your funds"]],
    steps: ["Sign the message in your wallet", "Writing your ENS records on Sepolia", "Name live"],
  }, async (step) => {
    // On a phone the page is suspended while the wallet app is open, so the reply can be lost even though the
    // claim went through. Watch the chain too: once the name points to this wallet, the claim is done.
    const live = async () => String(await ensText(full, ENS_KEYS.address)).toLowerCase() === account.toLowerCase();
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
      Object.assign(body, signedRequest());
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

// ---------- new deal form ----------
// Either side can write the offer. `replacing` is an open deal these terms change.
let myRole = "buyer", replacing = null;
const otherRole = () => (myRole === "buyer" ? "seller" : "buyer");
function setRole(role) {
  myRole = role;
  document.querySelectorAll("#d-role button").forEach((b) => { b.classList.toggle("on", b.dataset.role === role); b.setAttribute("aria-pressed", String(b.dataset.role === role)); });
  $("d-other-label").textContent = role === "buyer" ? "Seller" : "Buyer";
  $("d-role-hint").textContent = role === "buyer"
    ? "You ask for the work. The seller has to accept before you pay."
    : "You offer the work. The buyer agrees by paying into the escrow.";
  $("d-open").textContent = role === "buyer" ? "Send request to the seller" : "Send offer to the buyer";
  checkOther();
}
document.querySelectorAll("#d-role button").forEach((b) => (b.onclick = () => setRole(b.dataset.role)));

const PARTS = { item: "d-item", doneWhen: "d-done", proof: "d-proof", revisions: "d-rev", quantity: "d-qty", maxDays: "d-days" };
const WRITTEN = ["item", "doneWhen", "proof"];
const fillTerms = (t) => { for (const [part, id] of Object.entries(PARTS)) $(id).value = t[part] ?? ""; };
$("d-template").innerHTML = TEMPLATES.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join("");
$("d-template").onchange = (e) => { fillTerms(TEMPLATES.find((t) => t.id === e.target.value)); selectBlank(); };
for (const part of WRITTEN) $(PARTS[part]).maxLength = LIMITS[part];
// Moves the person to the next [blank] that still needs an answer.
function selectBlank() {
  for (const part of WRITTEN) {
    const box = $(PARTS[part]), found = /\[[^\]]*\]/.exec(box.value);
    if (found) { box.focus(); box.setSelectionRange(found.index, found.index + found[0].length); return; }
  }
}

const hashOf = (text) => keccak256(toBytes(text));
const policyHash = hashOf(canonicalPolicy(PLATFORM_POLICY));
// The text is used only if it matches the fingerprint in the deal.
async function policyFor(hash) {
  const policy = hash === policyHash ? PLATFORM_POLICY : await api(`/policy/${hash}`);
  if (hashOf(canonicalPolicy(policy)) !== hash) throw new Error("This policy text does not match the deal");
  return policy;
}
async function showPolicy(hash) {
  const policy = await policyFor(hash);
  await dialog({ title: `${policy.platform} policy, version ${policy.version}`, what: `<span class="policy">${esc(policy.text)}</span>`, rows: [["Fingerprint", `<span class="mono">${esc(hash)}</span>`]], steps: [], confirm: "Done" });
  $("modal").hidden = true;
}
$("d-policy").textContent = `Read the ${PLATFORM_POLICY.platform} policy (version ${PLATFORM_POLICY.version})`;
$("d-policy").onclick = () => busy(null, () => showPolicy(policyHash));

function stopReplacing() { replacing = null; $("d-replacing").hidden = true; }
$("d-replacing-stop").onclick = stopReplacing;
function suggestChanges(d, role, otherName) {
  $("d-other").value = otherName || (role === "buyer" ? d.seller : d.buyer);
  setRole(role);
  $("d-template").value = "blank";
  fillTerms(d.terms);
  $("d-amt").value = formatEther(d.amount);
  replacing = d.id;
  $("d-replacing-id").textContent = `#${d.id}`;
  $("d-replacing").hidden = false;
  $("newdeal").scrollIntoView({ behavior: "smooth", block: "start" });
}

// Live check of the other side: shows who the name really points to before a deal is opened.
let otherTimer = null, otherSeq = 0;
async function checkOther() {
  const box = $("d-other-check"), raw = $("d-other").value.trim(), seq = ++otherSeq;
  const show = (cls, html) => { if (seq === otherSeq) { box.className = `seller-check ${cls}`; box.innerHTML = html; } };
  if (!raw) return show("", "");
  show("", `<span class="muted">Checking this ${otherRole()}...</span>`);
  try {
    const { address, name } = await resolveIdentity(raw);
    const [standing, username] = await Promise.all([readStanding(address), usernameOf(address)]);
    const line = `Score <b>${esc(standing.score)}</b>: ${esc(standingLine(standing))}.`;
    const wallet = `<code>${esc(short(address))}</code>`;
    if (name && username && name.split(".")[0] === username) show("good", `<b>Verified member.</b> ${esc(name)} belongs to wallet ${wallet}. ${line}`);
    else if (name) show("warn", `<b>Not verified.</b> ${esc(name)} points to ${wallet}, but it is not a matching Imshubs member record. ${line} Check with them before you go ahead.`);
    else show(username ? "good" : "warn", username ? `Wallet ${wallet} has the Imshubs profile <b>${esc(username)}</b>. ${line}` : `Wallet ${wallet} has no Imshubs profile yet. ${line}`);
  } catch {
    show("bad", `<b>No member found</b> for "${esc(raw)}". Check the spelling, or paste their wallet address.`);
  }
}
$("d-other").addEventListener("input", () => { clearTimeout(otherTimer); otherTimer = setTimeout(checkOther, 450); });

// ---------- deals ----------
// The limits come from the contract (smallest deal) and the server (largest deal, longest delivery).
async function renderLimits() {
  const [min, limits] = await Promise.all([readEscrow("minAmount").catch(() => null), cfg.workerUrl ? api("/limits").catch(() => null) : null]);
  const amount = $("d-amt"), days = $("d-days");
  if (min !== null) amount.min = formatEther(min);
  if (limits) { amount.max = formatEther(BigInt(limits.maxDealWei)); days.max = limits.maxDeliveryDays; }
  if (min !== null && limits) $("d-amt-hint").textContent = `Between ${eth(min)} and ${eth(limits.maxDealWei)} in this demo.`;
  $("d-server").hidden = Boolean(limits);
}

// The readable terms and delivery note live on the server, and their hashes live on-chain. Each
// side also keeps a copy in this browser, so a lost server copy can be put back.
const copyKey = (id) => `imshubs.deal.${cfg.escrow.slice(2, 10)}.${id}`;
const localCopy = (id) => { try { return JSON.parse(localStorage.getItem(copyKey(id))) || {}; } catch { return {}; } };
const keepCopy = (id, part) => { try { localStorage.setItem(copyKey(id), JSON.stringify({ ...localCopy(id), ...part })); } catch {} };
const termsMatch = (chain, terms) => Boolean(terms) && hashOf(canonicalTerms(terms)) === chain.termsHash;
const deliveryMatches = (chain, delivery) => Boolean(delivery) && hashOf(canonicalDelivery(delivery)) === chain.deliveryHash;

$("newdeal").onsubmit = (e) => { e.preventDefault(); busy(e.submitter, async () => {
  needWallet();
  const read = (part) => $(PARTS[part]).value.trim();
  const terms = {
    item: read("item"), quantity: Number(read("quantity")), maxDays: Number(read("maxDays")), doneWhen: read("doneWhen"), proof: read("proof"),
    revisions: Number(read("revisions") || 0), offeredBy: myRole, policy: policyHash, replaces: replacing ?? "", ref: toHex(crypto.getRandomValues(new Uint8Array(8))),
  };
  const wrong = termsProblem(terms);
  if (wrong) { selectBlank(); throw new Error(wrong); }
  const { address: other, name } = await resolveIdentity($("d-other").value);
  const amountWei = parseEther($("d-amt").value || "0").toString(), selling = myRole === "seller", old = replacing;
  const body = { buyer: selling ? other : account, seller: selling ? account : other, amountWei, terms };
  const standing = await readStanding(other), more = selling || old;
  await act({
    title: selling ? "Send this offer" : "Send this request",
    what: selling ? "Opens a deal with your terms and confirms that you will deliver them. The buyer agrees by paying into the escrow." : "Asks the platform to open this deal. Nothing is paid yet. The seller has to accept first, and then you fund it.",
    rows: [[selling ? "Buyer" : "Seller", `${esc(name || short(other))} · score <b>${esc(standing.score)}</b><br><small>${esc(standingLine(standing))}</small>`], ["Terms", termsHtml(terms)], ["Amount", eth(amountWei)],
      ...(old ? [["Replaces", `Deal #${esc(old)}, which is cancelled after this one opens`]] : []),
      ["You sign", more ? "A message, then a transaction for each wallet step after it" : "A message only. No transaction"],
      ["Network fee", more ? "Opening is free for you. Each transaction you send has a small network fee" : FREE], ["Imshubs fee", NOFEE]],
    steps: [selling ? "Sign your offer in your wallet" : "Sign the deal request in your wallet", "Opening the deal on Sepolia",
      ...(selling ? ["Confirm your offer in your wallet"] : []), ...(old ? [`Cancel deal #${old} in your wallet`] : []), "Deal open"],
    confirm: selling ? "Send offer" : "Send request",
  }, async (step) => {
    let at = 0;
    const send = async (functionName, id) => {
      step(++at);
      const call = { address: cfg.escrow, abi: escrowAbi, functionName, args: [BigInt(id)] };
      await pub.simulateContract({ ...call, account });
      const receipt = await pub.waitForTransactionReceipt({ hash: await wallet.writeContract(call) });
      if (receipt.status !== "success") throw new Error("The transaction did not go through");
    };
    step(at); Object.assign(body, signedRequest()); body.signature = await wallet.signMessage({ message: dealMessage(body) });
    step(++at); const r = await post("/deal", body); keepCopy(r.id, { terms });
    // From here the deal exists. If a later signature is refused, its card still offers that step.
    let next = selling ? " The buyer can now pay." : " The seller has to accept it before you can pay.";
    if (selling) try { await send("acceptDeal", r.id); } catch { next = " You have not confirmed it yet. Use the button on the deal below."; }
    if (old) try { await send("cancel", old); } catch { next += ` Deal #${esc(old)} is still open. Cancel it below.`; }
    stopReplacing(); step(++at); await renderDeals();
    return `Deal #${esc(r.id)} is open.${next} ${txLink(r.tx)}`;
  });
}); };

// The agreed terms, written the same way everywhere.
const termsHtml = (t) => `<b>${esc(t.quantity)} x ${esc(t.item)}</b> within ${esc(plural(t.maxDays, "day"))} of payment
  <span class="term"><i>Done when</i>${esc(t.doneWhen)}</span><span class="term"><i>Proof needed</i>${esc(t.proof)}</span><span class="term"><i>Revisions included</i>${Number(t.revisions) ? esc(t.revisions) : "None"}</span>`;

const STAGES = ["Opened", "Accepted", "Funded", "Delivered", "Settled"];
const REACHED = { Created: 1, Accepted: 2, Funded: 3, Delivered: 4, Disputed: 4 };
const STATE_TEXT = { Created: "Waiting for seller", Accepted: "Waiting for payment", Funded: "Waiting for delivery", Delivered: "Buyer is checking", Disputed: "In dispute" };
function track(state) {
  const reached = REACHED[state] ?? STAGES.length, stopped = state === "Cancelled" || state === "Refunded";
  return `<ol class="track">${STAGES.map((s, i) => `<li class="${i < reached ? (stopped && i === STAGES.length - 1 ? "bad" : "done") : ""}">${i === STAGES.length - 1 ? (state === "Disputed" ? "In dispute" : stopped ? state : s) : s}</li>`).join("")}</ol>`;
}

let dealSig = "", dealsRefreshing = false;
async function renderDeals(quiet = false) {
  const live = $("deal-list");
  if (!quiet) { dealSig = await buildDeals(live, false); stampLive(); return; }
  const typing = live.contains(document.activeElement) && /INPUT|TEXTAREA/.test(document.activeElement.tagName);
  if (dealsRefreshing || typing || !account || !$("modal").hidden || $("deals").hidden || document.hidden) return;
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

// The server keeps a list of each wallet's deals. If it is down, the same list is read from the chain.
async function dealIds() {
  if (cfg.workerUrl) try { return { ids: (await api(`/deals/${account}`)).ids, server: true }; } catch {}
  const created = eventOf(escrowAbi, "EscrowCreated"), raised = eventOf(escrowAbi, "DisputeRaised");
  const found = await Promise.all([
    findLogs({ address: cfg.escrow, event: created, args: { buyer: account } }),
    findLogs({ address: cfg.escrow, event: created, args: { seller: account } }),
    findLogs({ address: cfg.escrow, event: raised, args: { arbiter: account } }),
  ]);
  const ids = [...new Set(found.flat().map((l) => l.args.escrowId))].sort((a, b) => (a < b ? -1 : 1));
  return { ids: ids.map(String), server: false };
}

// One deal: the state from the chain, the readable text from the server or this browser's copy.
async function loadDeal(id, server) {
  const chain = await readEscrow("getDeal", [BigInt(id)]);
  const saved = server ? await api(`/deal/${id}`).catch(() => ({})) : {}, copy = localCopy(id);
  const pick = (matches, part) => [saved[part], copy[part]].find((x) => matches(chain, x)) ?? null;
  const terms = pick(termsMatch, "terms"), delivery = pick(deliveryMatches, "delivery");
  const missing = { ...(terms && !saved.terms && { terms }), ...(delivery && !saved.delivery && { delivery }) };
  if (server && Object.keys(missing).length) post("/details", { id, ...missing }).catch(() => {});
  if (terms || delivery) keepCopy(id, { ...(terms && { terms }), ...(delivery && { delivery }) });
  const state = STATES[chain.state], byJury = chain.arbiter === juryAddress;
  const juryCase = byJury && state === "Disputed" ? await readJury("getCase", [BigInt(id)]) : null;
  const sent = juryCase && BigInt(juryCase.openedBy) !== 0n ? juryCase : null;
  // A trial run tells whether the ruling is final. Before that the court refuses it.
  const rulingReady = Boolean(sent && !sent.ruled && (await pub.simulateContract({ address: juryAddress, abi: juryAbi, functionName: "carryOutRuling", args: [BigInt(id)], account }).then(() => true, () => false)));
  return { id, ...chain, state, terms, delivery, byJury, juryCase: sent, rulingReady };
}

const statementCache = new Map();
function statementsOf(d) {
  const key = `${d.id}:${d.responded}`;
  if (!statementCache.has(key)) statementCache.set(key, (async () => {
    const args = { escrowId: BigInt(d.id) };
    const [raised, answered] = await Promise.all(["DisputeRaised", "DisputeAnswered"].map((n) => findLogs({ address: cfg.escrow, event: eventOf(escrowAbi, n), args, max: 1 })));
    return { reason: raised[0]?.args.reason, answer: answered[0]?.args.statement };
  })().catch(() => { statementCache.delete(key); return {}; }));
  return statementCache.get(key);
}

function saveCopyFile(d) {
  const { id, platform, buyer, seller, arbiter, amount, termsHash, deliveryHash, terms, delivery } = d;
  const text = JSON.stringify({ network: cfg.chainId, escrow: cfg.escrow, id, platform, buyer, seller, arbiter, amountWei: String(amount), termsHash, deliveryHash, terms, delivery }, null, 2);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  a.download = `imshubs-deal-${id}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const fileHash = async (file) => keccak256(new Uint8Array(await file.arrayBuffer()));

// What each side should know at this step. `ended` means the step's deadline has passed.
function guidance(d, role, ended, canRule) {
  const by = `<b>${esc(when(d.deadline))}</b>`, offered = d.terms?.offeredBy === "seller";
  const lines = {
    Created: {
      buyer: ended ? "The seller did not accept in time. This offer has expired." : offered ? `The seller wrote this offer and still has to confirm it, until ${by}. You pay only after that.` : `Waiting for the seller to accept, until ${by}. You pay only after that.`,
      seller: ended ? "This offer has expired." : offered ? `This is your offer. Confirm it before ${by} so the buyer can pay.` : `Read the terms and the arbiter above. Accepting means you agree to deliver on time. Open until ${by}.`,
    },
    Accepted: {
      buyer: ended ? "This offer has expired." : offered ? `The seller sent you this offer. Read the terms and the arbiter above. Paying before ${by} means you agree to them.` : `The seller accepted. Fund the escrow before ${by} to start the delivery time.`,
      seller: ended ? "The buyer did not pay in time. This offer has expired." : `You agreed to this deal. Do not start until the buyer has funded the escrow. They have until ${by}.`,
    },
    Funded: {
      buyer: ended ? "The seller did not deliver in time. You can take all your money back." : `The seller has until ${by} to deliver. If they do not, you can take all your money back.`,
      seller: ended ? "The delivery time has passed, so the buyer can take their money back. If you did deliver, ask them to release." : `The money is in the escrow. Deliver and mark it here before ${by}. If you do not, the buyer can take the money back and it counts against your record.`,
    },
    Delivered: {
      buyer: ended ? "Your checking time has ended. The seller can collect the payment now." : `Check what you received. Release or dispute before ${by}. If you do neither, the seller can collect.`,
      seller: ended ? "The buyer did not release or dispute in time. You can collect your payment now." : `The buyer is checking. If they do nothing, you can collect after ${by}.`,
    },
    Disputed: {
      buyer: ended ? "The arbiter did not rule in time. Either side can now claim an even split." : `The arbiter has until ${by} to rule. ${d.responded ? "The seller has answered." : `The seller can answer until <b>${esc(when(d.responseDeadline))}</b>.`}`,
      seller: ended ? "The arbiter did not rule in time. Either side can now claim an even split." : d.responded ? `You have answered. The arbiter has until ${by} to rule.` : `Give your side before <b>${esc(when(d.responseDeadline))}</b>. After that the arbiter can rule without it.`,
      arbiter: canRule ? `You can rule now. If you do not, either side can split the money after ${by}.` : `Wait for the seller's side. You can rule once they answer, or after <b>${esc(when(d.responseDeadline))}</b>.`,
    },
  };
  if (d.byJury && d.state === "Disputed") return juryGuidance(d, role, ended, canRule);
  return lines[d.state]?.[role] || "";
}
function juryGuidance(d, role, ended, canRule) {
  const by = `<b>${esc(when(d.deadline))}</b>`, sent = d.juryCase;
  if (sent?.ruled) return `The jury could not decide. ${ended ? "Either side can now claim an even split." : `If nothing else is agreed, either side can claim an even split after ${by}.`}`;
  if (d.rulingReady) return "<b>The jury has decided.</b> Carry out the ruling to settle this deal. Either side can do it.";
  if (ended) return `The jury did not rule in time. Either side can now claim an even split.${sent ? " A late ruling still counts until someone does." : ""}`;
  if (sent) return `This deal is with the jury. Jurors have the terms, both statements and the proof. If they do not rule before ${by}, either side can claim an even split.`;
  if (canRule) return `You can still settle this between you. If not, either side can send it to the jury before ${by}. If nobody does, the money can be split evenly.`;
  const answerBy = `<b>${esc(when(d.responseDeadline))}</b>`;
  return role === "seller" ? `Give your side before ${answerBy}. After that the buyer can send this to the jury without it.` : `The seller can answer until ${answerBy}. After that, or as soon as they answer, either side can send this to the jury.`;
}
const when = (t) => new Date(Number(t) * 1000).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

async function buildDeals(box, quiet) {
  const message = (text) => { box.innerHTML = `<div class="card"><p class="hint" style="margin:0">${text}</p></div>`; };
  if (!account) { message("Connect your wallet to see your deals."); return "none"; }
  if (!quiet) box.innerHTML = `<div class="card"><div class="skel skel-line w40"></div><div class="skel skel-line"></div><div class="skel skel-line w60"></div></div>`;
  const [{ ids, server }, pending, block, pts, juryFee] = await Promise.all([
    dealIds(), readEscrow("pendingWithdrawals", [account]), pub.getBlock({ blockTag: "latest" }), points,
    juryAddress ? readJury("courtFee").catch(() => null) : null,
  ]);
  // The contract checks deadlines against the chain's clock, so the app uses the same one.
  const now = block.timestamp;
  const everyone = await Promise.all(ids.slice().reverse().map((id) => loadDeal(id, server)));
  // An arbiter only needs the deals that reached a dispute.
  const deals = everyone.filter((d) => d.arbiter !== account || ["Disputed", "Resolved"].includes(d.state));
  const sig = [String(pending), String(server)];
  box.innerHTML = server ? "" : `<div class="card notice">The Imshubs server is not answering, so your deals were read from the blockchain. You can still accept, pay, release, refund and dispute. New deals have to wait.</div>`;
  if (pending > 0n) box.append(withdrawCard(pending));
  $("filter-arbiter").hidden = !deals.some((d) => d.arbiter === account);
  if (!deals.length) { box.insertAdjacentHTML("beforeend", `<div class="card"><p class="hint" style="margin:0">No deals yet. Start one above.</p></div>`); return sig.join("|"); }

  for (const d of deals) {
    const role = d.buyer === account ? "buyer" : d.seller === account ? "seller" : "arbiter";
    const ended = now > d.deadline, canRule = d.responded || now > d.responseDeadline;
    sig.push([d.id, d.state, d.responded, ended, canRule, Boolean(d.terms), Boolean(d.delivery), d.juryCase ? `case${d.juryCase.ruled}${d.rulingReady}` : ""].join(":"));
    box.append(await dealCard(d, { role, ended, canRule, pts, juryFee }));
  }
  return sig.join("|");
}

function withdrawCard(pending) {
  const w = document.createElement("div");
  w.className = "card";
  w.innerHTML = `<b>${eth(pending)}</b> is waiting for you in the escrow contract.<div class="actions"><button>Withdraw</button></div>`;
  w.querySelector("button").onclick = (e) => busy(e.target, () => sendTx({
    title: "Withdraw", what: "Sends the balance the escrow contract holds for you to your wallet.", rows: [["Amount", eth(pending)]], doneStep: "Withdrawn" }, "withdraw", []));
  return w;
}

// Shows the confirmation, sends one transaction and refreshes the list. `after` runs once it is confirmed.
const ESCROW = { address: cfg.escrow, abi: escrowAbi }, JURY = { address: juryAddress, abi: juryAbi };
const sendTx = async (spec, functionName, args, { value, after, to = ESCROW } = {}) => {
  const call = { ...to, functionName, args, value };
  await act({ ...spec, rows: [...spec.rows, ["You sign", "A transaction from your wallet"], ["Network fee", await feeFor(call)], ["Imshubs fee", NOFEE]], steps: ["Confirm in your wallet", "Waiting for Sepolia to confirm", spec.doneStep] },
    async (step) => {
      await pub.simulateContract({ ...call, account }); // a refusal is explained before the wallet opens
      step(0); const h = await wallet.writeContract(call);
      step(1);
      const receipt = await pub.waitForTransactionReceipt({ hash: h });
      if (receipt.status !== "success") throw new Error("The transaction did not go through. Nothing changed. Refresh and try again.");
      if (after) await after();
      step(2); await renderDeals();
      return `${spec.doneStep}. ${txLink(h)}`;
    });
};

// The jury's fee next to the size of the deal. It advises and never blocks.
function juryShare(fee, amount) {
  const share = feePercent(fee, amount), text = `${share < 0.1 ? "under 0.1" : share.toLocaleString(undefined, { maximumFractionDigits: 1 })}% of this deal`;
  return share > ADVISED_FEE_PERCENT ? `${text}. <b>That is a lot for a deal this size,</b> so try to settle it between you first. The choice is yours.` : `${text}.`;
}
async function sendToJury(d, role, fee, note) {
  if (fee === null) throw new Error("The court's fee could not be loaded. Try again in a moment");
  const [{ reason, answer }, policy, jurors] = await Promise.all([statementsOf(d), d.terms?.policy ? policyFor(d.terms.policy).catch(() => null) : null, jurorCount]);
  const evidence = caseEvidence({ chainId: cfg.chainId, escrow: cfg.escrow, deal: d, terms: d.terms, delivery: d.delivery, policy, reason, answer, note, openedBy: role });
  const has = (label, there) => `<span class="${there ? "ok" : "bad"}">${there ? "Included" : "Missing"}</span> ${label}`;
  await sendTx({
    title: "Send to jury",
    what: `${jurors ? esc(plural(jurors, "juror")) : "Jurors"} from Kleros, an independent court, will judge this deal. They are expected to be AI agents. Everything below goes to them in one step, and it is public and permanent.
      <details class="case"><summary>Read exactly what the jury gets</summary><span class="policy">${esc(JSON.parse(evidence).description)}</span></details>`,
    rows: [
      ["Sent together", [has("agreed terms", d.terms), has("what the seller delivered", d.delivery), has("buyer's reason", reason), answer ? has("seller's answer", true) : "No answer from the seller", has("platform policy", policy), note ? has("your note", true) : "No extra note"].join("<br>")],
      ...(d.terms ? [] : [["Careful", '<span class="bad">Without the agreed terms the jury may refuse to decide. If the other side has them, let them send the case.</span>']]),
      ["Jury fee", `<b>${eth(fee)}</b>, paid by you now. It is not returned, even if you win.<small class="muted block">It is ${juryShare(fee, d.amount)}</small>`],
      ["If someone appeals", "The other side has to pay as well, or it loses. Watch the case until it ends."],
    ],
    doneStep: "Sent to the jury", confirm: "Send to jury",
  }, "openCase", [BigInt(d.id), evidence], { value: fee, to: JURY });
}

const ADVICE = { release: "release", dispute: "dispute", ask: "ask the seller for proof", wait: "wait" };
async function dealCard(d, { role, ended, canRule, pts, juryFee }) {
  const id = BigInt(d.id), amount = eth(d.amount), holding = ["Funded", "Delivered", "Disputed"].includes(d.state);
  const [buyer, seller, arbiter] = await Promise.all([d.buyer, d.seller, d.arbiter].map(nameFor));
  const person = (address, known) => address === account ? "<b>You</b>" : `<span class="party">${avatarHtml(address, known?.name || "?")}${known ? `<b>${esc(known.name)}</b>${known.verified ? '<span class="chip good">ENS verified</span>' : ""}` : `<span class="mono">${esc(short(address))}</span>`}</span>`;
  const advice = d.terms && d.state === "Delivered" && role === "buyer" ? evaluateDelivery(d.terms, d.delivery) : null;
  const said = d.state === "Disputed" ? await statementsOf(d) : null;
  const gain = pts ? ` (+${pts.completed})` : "", win = pts ? ` (+${pts.won})` : "", loss = pts ? ` (−${pts.loss})` : "";

  const el = document.createElement("div");
  el.className = "card";
  el.dataset.role = role;
  el.dataset.deal = d.id;
  el.innerHTML = `<div class="deal-head"><strong>Deal #${esc(d.id)}</strong> <span class="tag ${esc(d.state)}">${esc(STATE_TEXT[d.state] || d.state)}</span><small>${role === "arbiter" ? "you are the arbiter" : `you are the ${role}`}</small></div>
    ${track(d.state)}
    <dl><dt>Terms</dt><dd>${d.terms ? termsHtml(d.terms) : `Not available right now. Ask the other side for their copy. Hash on-chain: <span class="mono">${esc(short(d.termsHash))}</span>`}</dd>
    ${d.terms?.policy ? `<dt>Platform policy</dt><dd><button type="button" class="textlink v-policy">Read the version both sides accept</button></dd>` : ""}
    ${d.terms?.replaces ? `<dt>Replaces</dt><dd>Deal #${esc(d.terms.replaces)}</dd>` : ""}
    <dt>Amount</dt><dd>${holding ? `<b>${amount}</b> held in escrow. <a href="${scan("address", esc(cfg.escrow))}" target="_blank" rel="noopener">Verify on Etherscan</a>` : amount}</dd>
    <dt>Buyer</dt><dd>${person(d.buyer, buyer)}</dd><dt>Seller</dt><dd>${person(d.seller, seller)}</dd>
    <dt>Arbiter</dt><dd>${d.byJury ? `<b>Kleros jury</b><small class="muted block">Rules only if the buyer disputes the delivery and one of you sends it the case. Whoever sends it pays the fee${juryFee === null ? ", which could not be loaded right now." : `: ${eth(juryFee)}, ${juryShare(juryFee, d.amount)}`}</small>` : `${person(d.arbiter, arbiter)}<small class="muted block">Rules only if the buyer disputes the delivery.</small>`}</dd>
    ${BigInt(d.deliveryHash) !== 0n ? `<dt>Seller reports</dt><dd>${d.delivery ? `${esc(d.delivery.quantity)} x ${esc(d.delivery.item)}${d.delivery.fileHash ? `<small class="muted block">File fingerprint <span class="mono">${esc(short(d.delivery.fileHash))}</span></small>` : ""}${d.delivery.note ? `<span class="term"><i>Proof given</i>${esc(d.delivery.note)}</span>` : ""}` : "Marked as delivered. The details are not available right now."}</dd>` : ""}</dl>
    ${said ? `<div class="statements"><div><b>Buyer says</b><p>${esc(said.reason || "No reason given.")}</p></div><div><b>Seller says</b><p>${esc(said.answer || (d.responded ? "Answer could not be loaded." : "No answer yet."))}</p></div></div>` : ""}
    ${advice ? `<div class="agent"><b>Buyer agent check</b><p>Suggests: <b class="${advice.action === "release" ? "ok" : "bad"}">${esc(ADVICE[advice.action])}</b>, because ${esc(advice.reasons.join("; "))}.</p><small class="hint">It only compares the terms with what the seller typed. It cannot see what you received, so check before you decide.</small></div>` : ""}
    <p class="hint guide">${guidance(d, role, ended, canRule)}</p>
    <div class="extra"></div><div class="actions"></div>`;

  if (d.terms?.policy) el.querySelector(".v-policy").onclick = () => busy(null, () => showPolicy(d.terms.policy));
  const actions = el.querySelector(".actions"), extra = el.querySelector(".extra");
  const add = (label, cls, work) => { const b = document.createElement("button"); b.type = "button"; b.textContent = label; if (cls) b.className = cls; b.onclick = () => busy(b, async () => { await work(); }); actions.append(b); };
  const field = (html) => { const f = document.createElement("div"); f.className = "deliver"; f.innerHTML = html; extra.append(f); return f; };
  const need = (f, text) => { const v = f.querySelector("textarea").value.trim(); if (!v) throw new Error(text); return v; };
  const other = role === "buyer" ? "seller" : "buyer";

  // Before any money moves
  if (["Created", "Accepted"].includes(d.state)) {
    const writer = d.terms?.offeredBy ?? "buyer";
    if (!ended && role === "seller" && d.state === "Created") add(writer === "seller" ? "Confirm my offer" : "Accept deal", "", () => sendTx({
      title: writer === "seller" ? "Confirm your offer" : "Accept this deal", what: "You agree to the terms, the delivery time and the arbiter named on this deal. The buyer can pay once you accept.",
      rows: [["You will receive", `<b>${amount}</b> when the buyer releases`], ["If you do not deliver in time", `The buyer is refunded and it counts against your record${loss}`]], doneStep: "Accepted" }, "acceptDeal", [id]));
    if (!ended && role === "buyer" && d.state === "Accepted") add(`Fund ${amount} into escrow`, "", () => sendTx({
      title: "Fund the escrow", what: "You agree to the terms and the arbiter on this deal. The amount moves from your wallet into the escrow contract, which holds it until the deal ends. Imshubs does not hold it, and neither does the seller.",
      rows: [["Amount moved", `<b>${amount}</b> into the escrow contract`]], doneStep: "Funded" }, "fundEscrow", [id], { value: d.amount }));
    if (!ended && d.terms) add("Suggest changes", "alt", async () => suggestChanges(d, role, (role === "buyer" ? seller : buyer)?.name));
    const label = ended ? "Clear expired offer" : role !== writer && !(role === "seller" && d.state === "Accepted") ? "Decline" : "Cancel deal";
    add(label, "alt", () => sendTx({ title: label, what: "Closes this deal. No money has moved, and nobody's record changes.", rows: [["Funds", "None"]], doneStep: "Cancelled" }, "cancel", [id]));
  }

  // Seller delivers
  if (role === "seller" && d.state === "Funded" && !ended) {
    const f = field(`<div class="row"><label>Item delivered<input class="v-item" value="${esc(d.terms?.item)}"></label><label>Quantity<input class="v-qty" type="number" min="0" step="any" placeholder="${esc(d.terms?.quantity)}"></label></div>
      ${d.terms?.proof ? `<p class="hint">The terms ask for this proof: <b>${esc(d.terms.proof)}</b></p>` : ""}
      <label>File you delivered<input class="v-file" type="file"></label><small class="hint">The file stays on your device. Only its fingerprint is recorded, so the buyer can check they got the same file. Send the file to the buyer yourself.</small>
      <label class="after-hint">Other proof, such as a link or tracking number<input class="v-note" maxlength="${LIMITS.note}"></label><small class="hint">This is public. Do not include private details.</small>`);
    add("Mark as delivered", "", async () => {
      const item = f.querySelector(".v-item").value.trim(), quantity = Number(f.querySelector(".v-qty").value), file = f.querySelector(".v-file").files[0], note = f.querySelector(".v-note").value.trim();
      if (!item || !(quantity > 0)) throw new Error("Enter what you delivered and how many");
      if (d.terms?.proof && !file && !note) throw new Error("Add the proof the terms ask for: a file, a link or a number");
      const delivery = { item, quantity, note, fileHash: file ? await fileHash(file) : "" };
      await sendTx({ title: "Mark as delivered", what: "Records on-chain that you have delivered, and starts the buyer's checking time.",
        rows: [["Delivered", `${esc(quantity)} x ${esc(item)}`], ["File", file ? esc(file.name) : "None"], ...(note ? [["Other proof", esc(note)]] : [])], doneStep: "Marked as delivered" },
      "markDelivered", [id, hashOf(canonicalDelivery(delivery))], { after: async () => { keepCopy(d.id, { delivery }); await post("/details", { id: d.id, delivery }).catch(() => {}); } });
    });
  }

  // Buyer checks a delivered file
  if (role !== "seller" && d.delivery?.fileHash && ["Delivered", "Disputed"].includes(d.state)) {
    const f = field(`<label>Check the file you received<input class="v-check" type="file"></label><small class="v-result hint" aria-live="polite">Compares it with the seller's fingerprint. The file stays on your device.</small>`);
    f.querySelector(".v-check").onchange = async (e) => {
      const file = e.target.files[0]; if (!file) return;
      const same = (await fileHash(file)) === d.delivery.fileHash, out = f.querySelector(".v-result");
      out.className = `v-result ${same ? "ok" : "bad"}`;
      out.textContent = same ? "Same file. This is exactly the file the seller recorded." : "Different file. This is not the file the seller recorded.";
    };
  }

  // Buyer settles
  if (role === "buyer" && holding) {
    if (d.state === "Funded" && ended) add("Take my money back", "", () => sendTx({
      title: "Take your money back", what: "The seller did not deliver in time, so the contract returns the full amount to you. This is recorded as not delivered for the seller.",
      rows: [["Amount returned", `<b>${amount}</b> to you`]], doneStep: "Money returned" }, "reclaimUndelivered", [id]));
    add(d.state === "Delivered" ? "Release payment" : "Release anyway", d.state === "Delivered" ? "" : "alt", () => sendTx({
      title: "Release payment to the seller", what: `Pays the seller from the escrow and records a completed deal. Both of you gain reputation${gain}. This cannot be undone.`,
      rows: [["Amount moved", `<b>${amount}</b> to the seller`]], doneStep: "Released" }, "release", [id]));
    if (d.state === "Delivered" && !ended) {
      const f = field(`<label>Something wrong? Say what happened<textarea rows="2" maxlength="${STATEMENT_LIMIT}" placeholder="e.g. Only 2 of the 4 reports arrived"></textarea></label>`);
      add("Dispute", "alt", async () => {
        const reason = need(f, "Write what is wrong with the delivery first");
        await sendTx({ title: "Dispute this delivery", what: `Freezes the money ${d.byJury ? "and lets the seller answer. After that, either of you can send the case to the jury" : "and asks the arbiter to rule after hearing the seller"}. The winner gains reputation${win} and the loser loses some${loss}. What you wrote is public and permanent.`,
          rows: [["You say", esc(reason)], ["Funds", "Stay in the escrow until settled"]], doneStep: "Dispute raised" }, "raiseDispute", [id, reason]);
      });
    }
  }

  // Seller settles
  if (role === "seller" && holding) {
    if (d.state === "Delivered" && ended) add("Collect payment", "", () => sendTx({
      title: "Collect your payment", what: `The buyer neither released nor disputed in time, so the contract lets you collect. Both of you gain reputation${gain}.`,
      rows: [["Amount moved", `<b>${amount}</b> to you`]], doneStep: "Payment collected" }, "claimAfterDeadline", [id]));
    if (d.state === "Disputed" && !d.responded) {
      const f = field(`<label>Your side of the story<textarea rows="2" maxlength="${STATEMENT_LIMIT}" placeholder="e.g. All 4 reports were sent by email on Monday"></textarea></label>`);
      add("Send my answer", "", async () => {
        const statement = need(f, "Write your answer first");
        await sendTx({ title: "Answer the dispute", what: "Records your side for whoever judges this. You can answer once. What you write is public and permanent.", rows: [["You say", esc(statement)]], doneStep: "Answer sent" }, "answerDispute", [id, statement]);
      });
    }
    add("Refund buyer", "alt", () => sendTx({
      title: "Refund the buyer", what: "Returns the full amount to the buyer and closes the deal. Nobody's record changes. This cannot be undone.",
      rows: [["Amount returned", `<b>${amount}</b> to the buyer`]], doneStep: "Refunded" }, "refund", [id]));
  }

  // Either side sends the dispute to the jury
  if (role !== "arbiter" && d.byJury && d.state === "Disputed" && canRule && !ended && !d.juryCase) {
    const f = field(`<label>Anything else the jury should see<textarea rows="2" maxlength="${LIMITS.caseNote}" placeholder="e.g. a link to the files. Leave empty if there is nothing to add"></textarea></label><small class="hint">The terms, both statements and the delivery details are added for you. Jurors may ignore anything sent later.</small>`);
    add("Send to jury", "", () => sendToJury(d, role, juryFee, f.querySelector("textarea").value.trim()));
  }

  if (role !== "arbiter" && d.rulingReady) add("Carry out the ruling", "", () => sendTx({
    title: "Carry out the ruling", what: `Settles the deal the way the jury decided and records it: the winner gains reputation${win} and the other side loses some${loss}. If the jury could not decide, the money stays in the escrow until it can be split.`,
    rows: [["Funds", `<b>${amount}</b> to the side the jury chose`]], doneStep: "Ruling carried out" }, "carryOutRuling", [id], { to: JURY }));

  // Arbiter rules
  if (role === "arbiter" && d.state === "Disputed" && canRule) for (const [who, address] of [["buyer", d.buyer], ["seller", d.seller]]) {
    add(`Rule for the ${who}`, "alt", () => sendTx({
      title: `Rule for the ${who}`, what: `Pays the full amount to the ${who}. The ${who} gains reputation${win} and the other side loses some${loss}. This is final.`,
      rows: [["Amount moved", `<b>${amount}</b> to the ${who}`]], doneStep: `Ruled for the ${who}` }, "resolveDispute", [id, address]));
  }
  if (role !== "arbiter" && d.state === "Disputed" && ended) add("Claim even split", "", () => sendTx({
    title: "Claim the even split", what: `${d.byJury ? "There is no ruling and the time is over" : "The arbiter did not rule in time"}, so the contract splits the money in half between you and the ${other}. Nobody's record changes.`,
    rows: [["Funds", `<b>${amount}</b> split between buyer and seller`]], doneStep: "Split claimed" }, "claimExpiredDispute", [id]));

  if (d.terms) add("Save a copy", "alt quiet", async () => saveCopyFile(d));
  return el;
}

// ---------- developers ----------
function renderContracts() {
  const link = (a) => `<a class="mono" href="${scan("address", esc(a))}" target="_blank" rel="noopener">${esc(a)}</a>`;
  $("contracts").innerHTML = `<dt>Network</dt><dd>Sepolia (chain ${esc(cfg.chainId)})</dd>
    <dt>Reputation</dt><dd>${link(cfg.reputation)}</dd><dt>Profile</dt><dd>${link(cfg.profile)}</dd>
    <dt>Escrow</dt><dd>${link(cfg.escrow)}</dd><dt>ENS parent</dt><dd>${esc(cfg.ensParent)}</dd>`;
}

$("see-it-move").hidden = !cfg.practice;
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

setRole("buyer");
renderDirectory();
renderLimits();
renderContracts();
renderAccount();
renderDeals();
const q = new URLSearchParams(location.search).get("name");
if (q) { $("q").value = q; $("search").requestSubmit(); }
try { if (localStorage.getItem("imshubs.connected") === "injected" && window.ethereum) busy(null, () => connect(false)); } catch {}
