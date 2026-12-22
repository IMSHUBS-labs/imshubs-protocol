// Small pieces of the page used by more than one screen.
import { avatar } from "./avatar.js";

export const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
export const short = (a) => `${a.slice(0, 6)}...${a.slice(-4)}`;
export const scan = (kind, v) => `https://sepolia.etherscan.io/${kind}/${v}`;
export const plural = (n, one, many = `${one}s`) => `${n} ${Number(n) === 1 ? one : many}`;
export const txLink = (h) => `<a href="${scan("tx", esc(h))}" target="_blank" rel="noopener">View transaction</a>`;

export function avatarHtml(address, fallback = "?", lg = false) {
  const size = lg ? " lg" : "";
  return /^0x[0-9a-f]{40}$/i.test(String(address || ""))
    ? `<div class="avatar drawn${size}" aria-hidden="true">${avatar(address)}</div>`
    : `<div class="avatar${size}">${esc(String(fallback)[0] || "?")}</div>`;
}

export const OUTCOME_TEXT = {
  Completed: ["Completed", true], DisputeWon: ["Won a dispute", true],
  DisputeLost: ["Lost a dispute", false], Defaulted: ["Did not deliver in time", false],
};
export function timeline(items, empty = "No outcomes yet. A record grows as deals settle.") {
  if (!items.length) return `<p class="hint">${esc(empty)}</p>`;
  return `<ul class="timeline">${items.map((h) => {
    const [text, good] = OUTCOME_TEXT[h.outcome];
    const date = h.time ? ` · ${esc(h.time.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }))}` : "";
    return `<li><span class="delta ${good ? "up" : "down"}">${good ? "+" : "−"}</span>
    <div>${esc(h.title || text)}<small>${h.title ? `${esc(text)} · ` : ""}${esc(h.platformName || short(h.platform))}${date}</small></div>
    <a href="${scan("tx", esc(h.tx))}" target="_blank" rel="noopener" title="View on Etherscan">score ${esc(h.score)}</a></li>`;
  }).join("")}</ul>`;
}
