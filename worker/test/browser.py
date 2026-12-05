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
try { localStorage.clear(); } catch (e) {}
window.ethereum = { request: async ({method, params}) => JSON.parse(await window.__rpc(method, JSON.stringify(params || []))), on(){} };
"""

errors = []
SHOTS = len(sys.argv) > 1 and sys.argv[1] == "--shots"

def confirm(page, expect=None):
    page.wait_for_selector("#modal:not([hidden]) #modal-confirm:not([hidden])")
    page.click("#modal-confirm")
    page.wait_for_selector("#m-result:not(:empty)", timeout=60000)
    result = page.inner_text("#m-result")
    if "err" in (page.get_attribute("#m-result", "class") or ""): raise Exception("action failed: " + result)
    page.click("#m-cancel")
    return result

def confirm_after(page, label):
    page.click(f"text={label}")
    return confirm(page)

def connect_as(page, who, prefix):
    current["account"] = who
    page.reload(); page.click("#connect")
    page.wait_for_function(f"document.getElementById('connect').textContent.includes('{prefix}')")

with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width":1280,"height":900}, device_scale_factor=2 if SHOTS else 1)
    shot = lambda n: SHOTS and page.screenshot(path=f"/tmp/shots/{n}.png", full_page=True)
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.expose_function("__rpc", lambda m, ps: json.dumps(handle(m, json.loads(ps))))
    page.add_init_script(MOCK)
    page.goto("http://localhost:8788/"); page.wait_for_timeout(800); shot("01-home")
    page.wait_for_selector("#livebar a"); assert page.locator("#livebar a").count() == 3; page.wait_for_function("document.querySelector(\"#livebar\").innerText.includes(\"held by the escrow contract\")"); print("live bar:", page.inner_text("#livebar").replace("\n"," "))
    page.click("#connect"); page.wait_for_function("document.getElementById('connect').textContent.includes('...')")
    print("connected")

    page.click("nav [data-tab=account]"); page.wait_for_selector("#signup:not([hidden])"); shot("02-account-signup")
    page.fill("#username", "amaka"); page.click("#signup button")
    page.wait_for_selector("#modal:not([hidden])"); page.wait_for_timeout(400); shot("03-confirm-create-profile")
    print("profile:", confirm(page).split(".")[0])
    page.wait_for_selector("#acct-state .card"); page.wait_for_timeout(400); shot("04-account-created")

    connect_as(page, SELLER, "0x3C44")
    page.click("nav [data-tab=account]"); page.wait_for_selector("#signup:not([hidden])")
    page.fill("#username", "tunde"); page.click("#signup button"); confirm(page)
    print("seller profile created")

    connect_as(page, BUYER, "0x7099")
    page.click("nav [data-tab=deals]")
    page.fill("#d-seller", SELLER); page.wait_for_selector("#d-seller-check.good"); print("seller check:", page.inner_text("#d-seller-check")[:60]); shot("16-seller-check")
    page.fill("#d-seller", "nobody.imshubs.eth"); page.wait_for_selector("#d-seller-check.bad"); print("unknown seller flagged")
    page.fill("#d-seller", "0x000000000000000000000000000000000000dEaD"); page.wait_for_selector("#d-seller-check.warn"); print("address with no profile flagged")
    page.fill("#d-seller", SELLER); page.wait_for_selector("#d-seller-check.good"); page.fill("#d-item", "market report"); page.fill("#d-qty", "4"); page.fill("#d-days", "7"); page.fill("#d-amt", "0.005")
    page.click("#newdeal button"); page.wait_for_selector("#modal:not([hidden])"); page.wait_for_timeout(400); shot("05-confirm-open-deal")
    print("deal:", confirm(page).split(".")[0])
    page.wait_for_selector("text=Fund 0.005 ETH into escrow"); page.click("text=Fund 0.005 ETH into escrow")
    page.wait_for_selector("#modal:not([hidden])"); page.wait_for_timeout(400); shot("06-confirm-fund")
    confirm(page); page.wait_for_selector("#deal-list .tag.Funded"); print("funded")
    assert "Held in escrow" in page.inner_text("#deal-list") and page.locator("#deal-list a:text-is(\"verify on Etherscan\")").count() >= 1; print("held amount and Etherscan link shown")

    assert page.locator("#deal-list .party .avatar.idn").count() >= 1; print("deal card shows the other side:", page.locator("#deal-list .party").first.inner_text().replace("\n", " "))
    # A second window for the buyer that is never reloaded: it must pick up the seller's delivery by itself.
    watch = b.new_page(viewport={"width":1280,"height":900})
    watch.on("pageerror", lambda e: errors.append(str(e)))
    def buyer_only(m, ps):
        params = json.loads(ps)
        if m in ("eth_requestAccounts", "eth_accounts"): return json.dumps([BUYER])
        return json.dumps(handle(m, params))
    watch.expose_function("__rpc", buyer_only); watch.add_init_script(MOCK)
    watch.goto("http://localhost:8788/"); watch.click("#connect")
    watch.wait_for_function("document.getElementById('connect').textContent.includes('0x7099')")
    watch.click("nav [data-tab=deals]"); watch.wait_for_selector("#deal-list .tag.Funded")
    assert "not submitted" in watch.inner_text("#deal-list")

    connect_as(page, SELLER, "0x3C44")
    page.click("nav [data-tab=deals]"); page.wait_for_selector("text=Submit delivery")
    inputs = page.locator("#deal-list .deliver input")
    inputs.nth(1).fill("4"); inputs.nth(2).fill("5"); page.click("text=Submit delivery"); confirm(page)
    print("delivery submitted")
    watch.wait_for_selector("#deal-list >> text=Agent says", timeout=30000); print("buyer window updated by itself, no reload")
    watch.click("#deal-filter [data-f=seller]"); assert watch.locator("#deal-list > [data-role=buyer]:visible").count() == 0
    watch.click("#deal-filter [data-f=all]"); print("deal filter works"); watch.close()

    connect_as(page, BUYER, "0x7099")
    page.click("nav [data-tab=deals]"); page.wait_for_selector("text=Agent says"); page.wait_for_timeout(400); shot("07-deal-agent-check")
    print("agent says:", page.locator(".agent dd").first.inner_text())
    page.click("text=Release funds"); page.wait_for_selector("#modal:not([hidden])"); page.wait_for_timeout(400); shot("08-confirm-release")
    confirm(page); page.wait_for_selector("#deal-list .tag.Completed", timeout=40000); page.wait_for_timeout(400); shot("09-deal-completed")
    print("released, deal Completed")

    # Timeouts: a funded deal nobody settles, then a dispute nobody resolves.
    def new_deal(item):
        page.fill("#d-seller", SELLER); page.fill("#d-item", item); page.fill("#d-qty", "1"); page.fill("#d-days", "7"); page.fill("#d-amt", "0.002")
        page.click("#newdeal button"); confirm(page)
        page.wait_for_selector("text=Fund 0.002 ETH into escrow"); page.click("text=Fund 0.002 ETH into escrow"); confirm(page)
        page.wait_for_selector("#deal-list .tag.Funded")
    new_deal("silent deal")
    page.wait_for_selector("text=Release or dispute before"); print("buyer sees the release deadline")
    connect_as(page, SELLER, "0x3C44"); page.click("nav [data-tab=deals]")
    page.wait_for_selector("text=you can collect the payment after"); print("seller sees when payment becomes collectable")
    rpc("evm_increaseTime", [8 * 86400]); rpc("evm_mine", [])
    page.reload(); page.click("#connect"); page.wait_for_function("document.getElementById('connect').textContent.includes('0x3C44')")
    page.click("nav [data-tab=deals]"); page.wait_for_selector("text=Collect payment")
    print("collect:", confirm_after(page, "Collect payment").split(".")[0])
    page.wait_for_selector("#deal-list .tag.Completed")

    connect_as(page, BUYER, "0x7099"); page.click("nav [data-tab=deals]")
    new_deal("disputed deal")
    page.click("#deal-list .card:first-of-type button:text-is(\"Dispute\")"); confirm(page); page.wait_for_selector("#deal-list .tag.Disputed")
    page.wait_for_selector("text=The platform has until"); print("dispute shows the platform deadline")
    rpc("evm_increaseTime", [4 * 86400]); rpc("evm_mine", [])
    page.reload(); page.click("#connect"); page.wait_for_function("document.getElementById('connect').textContent.includes('0x7099')")
    page.click("nav [data-tab=deals]"); page.wait_for_selector("text=Claim even split"); shot("15-claim-even-split")
    print("split:", confirm_after(page, "Claim even split").split(".")[0])
    page.wait_for_selector("#deal-list .tag.Resolved")

    page.click("#connect"); page.wait_for_selector("#wallet-menu:not([hidden])"); shot("10-wallet-menu")
    page.click("#wm-disconnect"); page.wait_for_function("document.getElementById('connect').textContent === 'Connect wallet'")
    print("disconnected")

    page.click("nav [data-tab=discover]"); page.fill("#q", SELLER); page.click("#search button")
    page.wait_for_selector("#card .timeline li", timeout=30000)
    page.wait_for_timeout(500)
    print("seller score:", page.inner_text("#card .bigscore .score"), "| history:", page.inner_text("#card .timeline li").replace("\n", " "))
    shot("11-profile-with-history")
    page.click("nav [data-tab=build]"); page.wait_for_timeout(400); shot("12-developers")
    # A wallet that never answers must not trap the person in the dialog.
    current["account"] = BUYER; page.reload()
    page.evaluate("const r = window.ethereum.request; window.ethereum.request = (a) => a.method === 'personal_sign' ? new Promise(() => {}) : r.call(window.ethereum, a); null")
    page.click("#connect"); page.wait_for_function("document.getElementById('connect').textContent.includes('0x7099')")
    page.click("nav [data-tab=deals]"); page.fill("#d-seller", SELLER); page.wait_for_selector("#d-seller-check.good")
    page.fill("#d-item", "stuck test"); page.fill("#d-qty", "1"); page.fill("#d-days", "3"); page.fill("#d-amt", "0.001")
    page.click("#newdeal button"); page.wait_for_selector("#modal:not([hidden])"); page.click("#modal-confirm")
    page.wait_for_selector("#m-result:has-text('Still waiting')", timeout=40000)
    page.click("#m-cancel"); page.wait_for_selector("#modal", state="hidden"); print("stuck wallet: a way out appears and works")
    page.reload(); page.wait_for_timeout(500)
    page.click("nav [data-tab=discover]")
    page.fill("#q", "nobodyhasthisname"); page.click("#search button")
    page.wait_for_selector("text=No member name contains"); print("partial search with no match is explained")
    if SHOTS:
        m = b.new_page(viewport={"width":390,"height":844}, device_scale_factor=2)
        m.add_init_script(MOCK)
        m.goto("http://localhost:8788/"); m.wait_for_timeout(800); m.screenshot(path="/tmp/shots/13-mobile-home.png", full_page=True)
        m.fill("#q", SELLER); m.click("#search button"); m.wait_for_selector("#card .timeline li"); m.wait_for_timeout(400)
        m.locator("#card").screenshot(path="/tmp/shots/14-mobile-profile.png")
    b.close()

print("console errors:", [e for e in errors if "favicon" not in e])
