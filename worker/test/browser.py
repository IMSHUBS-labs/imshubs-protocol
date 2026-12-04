# Drives the web app in a real browser against the local stack, with a mock wallet that signs
# through the local Hardhat node. Run after worker/test/serve.mjs prints READY.
import json, sys, urllib.request
from playwright.sync_api import sync_playwright

RPC = "http://127.0.0.1:8545"
BUYER = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8"
SELLER = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC"

def rpc(method, params):
    req = urllib.request.Request(RPC, json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(), {"content-type": "application/json"})
    out = json.load(urllib.request.urlopen(req))
    if "error" in out: raise Exception(out["error"])
    return out["result"]

rpc("hardhat_setBalance", [BUYER, hex(10**18)])
rpc("hardhat_setBalance", [SELLER, hex(10**18)])

current = {"account": BUYER}
def handle(method, params):
    if method == "eth_requestAccounts" or method == "eth_accounts": return [current["account"]]
    if method == "eth_chainId": return "0xaa36a7"
    if method == "wallet_switchEthereumChain": return None
    if method == "eth_sendTransaction":
        tx = dict(params[0]); tx.pop("chainId", None); tx["from"] = current["account"]
        return rpc("eth_sendTransaction", [tx])
    if method == "personal_sign": return rpc("personal_sign", [params[0], current["account"]])
    return rpc(method, params)

MOCK = """
window.__calls = (m, p) => window.__rpc(m, JSON.stringify(p));
window.ethereum = { request: async ({method, params}) => JSON.parse(await window.__rpc(method, JSON.stringify(params || []))), on(){} };
"""

errors = []
with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page()
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.expose_function("__rpc", lambda m, ps: json.dumps(handle(m, json.loads(ps))))
    page.add_init_script(MOCK)
    page.goto("http://localhost:8788/")
    page.click("#connect"); page.wait_for_function("document.getElementById('connect').textContent.includes('...')")
    print("connected")

    page.click("nav button[data-tab=account]")
    page.fill("#username", "amaka"); page.click("#signup button"); page.wait_for_selector("#acct-state .card", timeout=30000)
    print("profile created:", page.inner_text("#acct-state").replace("\n", " "))

    current["account"] = SELLER
    page.reload(); page.click("#connect"); page.wait_for_function("document.getElementById('connect').textContent.includes('0x3C44') ")
    page.click("nav button[data-tab=account]")
    page.fill("#username", "tunde"); page.click("#signup button"); page.wait_for_selector("#acct-state .card", timeout=30000)
    print("seller profile created")

    current["account"] = BUYER
    page.reload(); page.click("#connect"); page.wait_for_function("document.getElementById('connect').textContent.includes('0x7099')")
    page.click("nav button[data-tab=deals]")
    page.fill("#d-seller", SELLER); page.fill("#d-item", "market report"); page.fill("#d-qty", "4"); page.fill("#d-days", "7"); page.fill("#d-amt", "0.005")
    page.click("#newdeal button"); page.wait_for_selector("#deal-list .card", timeout=40000)
    print("deal opened:", page.inner_text("#deal-list .card").split("\n")[0])
    page.click("text=Fund 0.005 ETH into escrow"); page.wait_for_selector("text=Funded", timeout=40000)
    print("funded")

    current["account"] = SELLER
    page.reload(); page.click("#connect"); page.wait_for_function("document.getElementById('connect').textContent.includes('0x3C44')")
    page.click("nav button[data-tab=deals]"); page.wait_for_selector("text=Submit delivery")
    inputs = page.locator("#deal-list .card input")
    inputs.nth(1).fill("4"); inputs.nth(2).fill("5"); page.click("text=Submit delivery"); page.wait_for_selector("text=Delivery submitted")
    print("delivery submitted")

    current["account"] = BUYER
    page.reload(); page.click("#connect"); page.wait_for_function("document.getElementById('connect').textContent.includes('0x7099')")
    page.click("nav button[data-tab=deals]"); page.wait_for_selector("text=Agent says")
    print("agent says:", page.locator("dd:has-text('delivery matches')").first.inner_text())
    page.click("text=Release funds"); page.wait_for_selector("text=Completed", timeout=40000)
    print("released, deal Completed")

    page.click("nav button[data-tab=discover]"); page.fill("#q", SELLER); page.click("#search button")
    page.wait_for_selector("#card .score"); print("seller card score:", page.inner_text("#card .score"))
    page.fill("#q", "nobodyhasthisname"); page.click("#search button")
    page.wait_for_selector("text=No member name contains"); print("partial search with no match is explained")
    b.close()

print("console errors:", [e for e in errors if "favicon" not in e])
