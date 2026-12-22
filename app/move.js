// The "See it move" demo. Two sample platforms share nothing with each other: each one only reads
// and reports to the same practice record on-chain. The visitor gets a practice wallet, made in
// this browser, so no extension or test money is needed.
import { generatePrivateKey, keccak256, privateKeyToAccount, toBytes, toHex } from "./vendor/viem.js";
import { openChain } from "./chain.js";
import { REQUEST_LIFETIME_SECONDS, practiceMessage } from "./messages.js";
import { PRACTICE_PLATFORMS, jobContext, meetsNeeds } from "./practice.js";
import { avatarHtml, esc, plural, scan, short, timeline } from "./view.js";

const cfg = await (await fetch("config.json", { cache: "no-store" })).json();
const $ = (id) => document.getElementById(id);
const ready = Boolean(cfg.practice?.reputation && cfg.workerUrl);
const registry = ready ? openChain(cfg).openRegistry(cfg.practice.reputation, cfg.practice.deployBlock) : null;
const JOBS = Object.entries(PRACTICE_PLATFORMS).flatMap(([key, p]) => p.jobs.map((job) => ({ key, job, context: keccak256(toBytes(jobContext(key, job.id))) })));

// ---------- the practice wallet ----------
const STORE = `imshubs.practice.${cfg.practice?.reputation?.slice(2, 10) ?? ""}`;
let saved = {};
try { saved = JSON.parse(localStorage.getItem(STORE)) || {}; } catch {}
const keep = () => { try { localStorage.setItem(STORE, JSON.stringify(saved)); } catch {} };
if (!saved.key) saved = { key: generatePrivateKey(), connected: {}, allowed: {} };
keep();
const me = privateKeyToAccount(saved.key);

let standing = null, items = [], working = null;
const doneJob = (key, job) => items.find((i) => i.contextHash === JOBS.find((j) => j.key === key && j.job.id === job.id).context);

async function readRecord() {
  const [next, hist] = await Promise.all([registry.standing(me.address), registry.history(me.address)]);
  standing = next;
  items = hist.map((h) => ({ ...h, title: JOBS.find((j) => j.context === h.contextHash)?.job.title }));
}
const problem = (text) => { $("problem").hidden = !text; $("problem").textContent = text; };

// ---------- the two sample sites ----------
function summary(p) {
  if (!standing.outcomes) return `<b>You are new here.</b><span>No record found for this wallet yet.</span>`;
  const lost = standing.losses ? `, ${plural(standing.losses, "job")} not delivered` : "";
  const elsewhere = [...new Set(items.map((i) => i.platformName))].filter((n) => n !== p.name);
  if (elsewhere.length) return `<b>Welcome. We already know your record.</b><span>${plural(standing.record.completed, "job")} completed${lost}, including work on ${esc(elsewhere.join(" and "))}. Score ${esc(standing.score)}.</span>`;
  return `<b>Your record so far</b><span>${plural(standing.record.completed, "job")} completed${lost}. Score ${esc(standing.score)}.</span>`;
}

function jobRow(key, job) {
  const done = doneJob(key, job), open = meetsNeeds(job.needs, standing);
  const mine = working?.key === key && working.job === job.id;
  let action;
  if (done) action = `<span class="tag ${done.outcome === "Completed" ? "Completed" : "Disputed"}">${done.outcome === "Completed" ? "Delivered" : "Missed"}</span>`;
  else if (mine) action = `<span class="saving"><i></i>Saving to the blockchain</span>`;
  else if (!open) action = `<span class="lock">Locked</span>`;
  else action = `<div class="job-actions"><button type="button" data-result="delivered" data-job="${job.id}" ${working ? "disabled" : ""}>Deliver it</button><button type="button" class="alt" data-result="missed" data-job="${job.id}" ${working ? "disabled" : ""}>Miss the deadline</button></div>`;
  const rule = job.needs ? `<small>${open ? "Unlocked by your record" : `Needs ${plural(job.needs.completed, "completed job")} and ${job.needs.maxLosses ? `at most ${job.needs.maxLosses}` : "no"} missed jobs`}</small>` : "";
  return `<li class="${open || done ? "" : "locked"}"><div><b>${esc(job.title)}</b>${rule}</div>${action}</li>`;
}

function drawSite(key) {
  const p = PRACTICE_PLATFORMS[key], box = $(`site-${key}`);
  const bar = `<div class="site-bar"><i></i><i></i><i></i><span>sample site</span></div><div class="site-name"><b>${esc(p.name)}</b><small>${esc(p.kind)}</small></div>`;
  if (!saved.connected[key]) {
    const returning = key !== "a" && standing?.outcomes;
    box.innerHTML = `${bar}<div class="site-body"><p>${returning ? `${esc(p.name)} has never heard of you, and Platform A told it nothing.` : `Connect to see the jobs on ${esc(p.name)}.`}</p><button type="button" class="wide" data-connect ${ready && standing ? "" : "disabled"}>${returning ? "Connect the same wallet" : "Connect practice wallet"}</button></div>`;
    box.querySelector("[data-connect]").onclick = async () => { saved.connected[key] = true; keep(); draw(); };
    return;
  }
  if (!standing) { // a returning visitor, while the record loads
    box.innerHTML = `${bar}<div class="site-body"><div class="skel skel-line"></div><div class="skel skel-line w60"></div></div>`;
    return;
  }
  const ask = saved.allowed[key] ? "" : `<div class="ask"><b>Allow ${esc(p.name)} to add results to your record?</b><div class="job-actions"><button type="button" data-allow>Allow</button></div></div>`;
  box.innerHTML = `${bar}<div class="site-body"><div class="hello">${avatarHtml(me.address)}<div>${summary(p)}</div></div>${ask}
    <ul class="jobs ${ask ? "off" : ""}">${p.jobs.map((j) => jobRow(key, j)).join("")}</ul></div>`;
  const allow = box.querySelector("[data-allow]");
  if (allow) allow.onclick = () => { saved.allowed[key] = true; keep(); draw(); };
  box.querySelectorAll("[data-result]").forEach((b) => { b.disabled ||= Boolean(ask); b.onclick = () => finishJob(key, b.dataset.job, b.dataset.result); });
}

function drawLedger() {
  $("ledger").innerHTML = `<div class="cap">On the blockchain</div><div class="who">${avatarHtml(me.address, "?", true)}<div><strong>Your record</strong><small>${esc(short(me.address))}</small></div></div>
    ${standing ? timeline(items, "Empty. Results from any platform will appear here.") : `<div class="skel skel-line"></div><div class="skel skel-line w60"></div>`}
    ${ready ? `<a class="ledger-link" href="${scan("address", esc(cfg.practice.reputation))}" target="_blank" rel="noopener">View the contract</a>` : ""}`;
}

function draw() {
  drawSite("a"); drawSite("b"); drawLedger();
  const finished = Boolean(items.length), at = !saved.connected.a ? 0 : !finished ? 1 : !saved.connected.b ? 2 : 3;
  [...$("steps").children].forEach((li, i) => { li.className = i < at ? "done" : i === at ? "now" : ""; });
  $("after").hidden = at < 3;
}

// ---------- a platform reports a result ----------
async function finishJob(platform, job, result) {
  if (working) return;
  working = { key: platform, job }; problem(""); draw();
  try {
    const body = { user: me.address, platform, job, result, expires: Math.floor(Date.now() / 1000) + REQUEST_LIFETIME_SECONDS, nonce: toHex(crypto.getRandomValues(new Uint8Array(16))) };
    body.signature = await me.signMessage({ message: practiceMessage(body) });
    const res = await fetch(`${cfg.workerUrl}/practice`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "The result could not be saved");
    // Another network endpoint can be a few seconds behind, so wait until the result can be read.
    const before = items.length;
    for (let i = 0; i < 15; i++) {
      await readRecord();
      if (items.length > before) break;
      await new Promise((r) => setTimeout(r, 2000));
    }
    if (items.length === before) problem("The result was saved, but the network is slow to show it. Reload the page in a minute.");
  } catch (e) { problem(e instanceof TypeError ? "The demo server is not answering right now. Please try again later." : e.message); }
  finally { working = null; draw(); }
}

$("restart").onclick = () => { try { localStorage.removeItem(STORE); } catch {} location.reload(); };

draw();
if (!ready) problem("This demo is not switched on yet. It needs its practice contract to be deployed.");
else {
  try { await readRecord(); draw(); }
  catch { problem("The test network is not answering right now. Please reload in a minute."); }
}
