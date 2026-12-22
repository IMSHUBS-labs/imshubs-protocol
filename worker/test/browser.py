# Drives the web app in a real browser against the local stack, with a mock wallet that signs
# through the local Hardhat node. Run with: ./worker/test/run.sh browser
# Add --shots to save screenshots in /tmp/shots. Set CHROME_PATH to use an installed Chrome.
import json, os, sys, tempfile, urllib.request
from playwright.sync_api import sync_playwright

RPC, APP, SERVER = "http://127.0.0.1:8545", "http://localhost:8788/", "http://127.0.0.1:8787"
# Hardhat's public test accounts, in the same roles as worker/test/stack.mjs.
BUYER = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC"
SELLER = "0x90F79bf6EB2c4f870365E785982E1f101E93b906"
ARBITER = "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65"
SHOTS = "--shots" in sys.argv
DAY = 86400

def rpc(method, params):
    req = urllib.request.Request(RPC, json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(), {"content-type": "application/json"})
    out = json.load(urllib.request.urlopen(req))
    if "error" in out: raise Exception(out["error"])
    return out["result"]

current = {"account": BUYER}
def handle(method, params, account=None):
    account = account or current["account"]
    if method in ("eth_requestAccounts", "eth_accounts"): return [account]
    if method == "eth_chainId": return "0xaa36a7"
    if method == "wallet_switchEthereumChain": return None
    if method == "eth_sendTransaction":
        tx = dict(params[0]); tx.pop("chainId", None); tx["from"] = account
        return rpc("eth_sendTransaction", [tx])
    if method == "personal_sign": return rpc("personal_sign", [params[0], account])
    return rpc(method, params)

MOCK = """
window.ethereum = { request: async ({method, params}) => JSON.parse(await window.__rpc(method, JSON.stringify(params || []))), on(){} };
"""
errors = []

def new_page(browser, width=1280, height=900, account=None):
    page = browser.new_page(viewport={"width": width, "height": height}, device_scale_factor=2 if SHOTS else 1)
    page.set_default_timeout(20000)
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.expose_function("__rpc", lambda m, ps: json.dumps(handle(m, json.loads(ps), account)))
    page.add_init_script(MOCK)
    page.goto(APP)
    return page

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get("CHROME_PATH") or None)
    # One context, so each person's browser copy of a deal is kept between reloads.
    page = new_page(browser)
    if SHOTS: os.makedirs("/tmp/shots", exist_ok=True)
    def shot(name, target=None):
        if not SHOTS: return
        target = target or page
        target.wait_for_timeout(300); target.screenshot(path=f"/tmp/shots/{name}.png", full_page=True)

    def confirm():
        page.wait_for_selector("#modal:not([hidden]) #modal-confirm:not([hidden])")
        page.click("#modal-confirm")
        page.wait_for_selector("#m-result:not(:empty)")
        result = page.inner_text("#m-result")
        if "err" in (page.get_attribute("#m-result", "class") or ""): raise Exception("action failed: " + result)
        page.click("#m-cancel")
        return result.split(".")[0]
    def connect_as(who, target=None):
        current["account"] = who
        page.reload(); page.click("#connect")
        page.wait_for_function("document.getElementById('connect').textContent !== 'Connect wallet' && !document.getElementById('connect').disabled")
    def deals_as(who):
        connect_as(who); page.click("nav [data-tab=deals]")
        page.wait_for_selector("#deal-list .card"); page.wait_for_selector("#deal-list .skel", state="detached")
    NEWEST = "#deal-list [data-deal] >> nth=0 >>"
    def press(label): page.click(f"{NEWEST} button:text-is('{label}')")
    def step(label): press(label); return confirm()
    def tag(text): page.wait_for_selector(f"{NEWEST} .tag:text-is('{text}')")
    def later(seconds): rpc("evm_increaseTime", [seconds]); rpc("evm_mine", [])
    def ok(text): print("ok:", text)

    # ---------- home, accounts and names ----------
    page.wait_for_selector("#livebar:has-text('held by the escrow contract')"); shot("01-home"); ok("live bar shows the contracts")
    connect_as(BUYER); page.click("nav [data-tab=account]"); page.wait_for_selector("#signup:not([hidden])")
    page.fill("#username", "amaka--b"); page.click("#signup button"); page.wait_for_selector("#status .bad"); ok("bad username explained: " + page.inner_text("#status"))
    page.fill("#username", "amaka"); page.click("#signup button"); page.wait_for_selector("#modal:not([hidden])"); shot("02-confirm-profile"); ok(confirm())
    page.wait_for_selector("#acct-state .record"); shot("03-account")
    connect_as(SELLER); page.click("nav [data-tab=account]"); page.wait_for_selector("#signup:not([hidden])")
    page.fill("#username", "amaka"); page.click("#signup button"); page.wait_for_selector("#modal:not([hidden])"); page.click("#modal-confirm")
    page.wait_for_selector("#m-result.err:has-text('already taken')"); page.click("#m-cancel"); ok("taken username explained")
    page.fill("#username", "tunde"); page.click("#signup button"); ok(confirm())

    deals_as(BUYER)
    def seller_check(value, cls, text=""):
        page.fill("#d-seller", value); page.wait_for_selector(f"#d-seller-check.{cls}:has-text('{text}')")
    seller_check("tunde", "good", "Verified member"); shot("04-new-deal"); ok("name found through the Profile contract when ENS cannot answer")
    seller_check("nobody.imshubs.eth", "bad"); seller_check("0x000000000000000000000000000000000000dEaD", "warn"); ok("unknown sellers are flagged")
    page.wait_for_selector("#d-amt-hint:has-text('Between')"); ok("limits: " + page.inner_text("#d-amt-hint"))

    def open_deal(item):
        page.fill("#d-seller", SELLER); page.fill("#d-item", item); page.fill("#d-qty", "4"); page.fill("#d-days", "7"); page.fill("#d-amt", "0.005")
        page.click("#newdeal button"); page.wait_for_selector("#modal:not([hidden])")
        if item == "Market report": shot("05-confirm-open")
        confirm(); tag("Waiting for seller")
    def fund(item):
        deals_as(BUYER); open_deal(item)
        deals_as(SELLER); step("Accept deal"); tag("Waiting for payment")
        deals_as(BUYER); step("Fund 0.005 ETH into escrow"); tag("Waiting for delivery")
    def deliver(quantity="4", file=None):
        deals_as(SELLER)
        page.fill(f"{NEWEST} .v-qty", quantity)
        if file: page.set_input_files(f"{NEWEST} .v-file", file)
        step("Mark as delivered"); tag("Buyer is checking")

    # ---------- 1. the usual path, with a delivered file ----------
    open_deal("Market report")
    assert page.locator(f"{NEWEST} button:has-text('Fund')").count() == 0; ok("buyer cannot pay before the seller accepts")
    deals_as(SELLER); shot("06-seller-decides"); step("Accept deal"); tag("Waiting for payment")
    # A second window for the buyer that is never reloaded: it must follow the deal by itself.
    watch = new_page(browser, account=BUYER); watch.click("#connect"); watch.click("nav [data-tab=deals]"); watch.wait_for_selector(f"{NEWEST} .tag:text-is('Waiting for payment')")
    deals_as(BUYER); step("Fund 0.005 ETH into escrow"); tag("Waiting for delivery"); page.wait_for_selector("text=held in escrow"); ok("funded, with the held amount shown")
    folder = tempfile.mkdtemp(); right, wrong = os.path.join(folder, "report.txt"), os.path.join(folder, "other.txt")
    open(right, "w").write("the real report"); open(wrong, "w").write("something else")
    deliver(file=right); ok("delivered with a file fingerprint")
    watch.wait_for_selector("text=Buyer agent check", timeout=30000); ok("the open window updated by itself")
    watch.click("#deal-filter [data-f=seller]"); assert watch.locator("#deal-list > [data-role=buyer]:visible").count() == 0; ok("deal filter works"); watch.close()
    deals_as(BUYER)
    page.set_input_files(".v-check", wrong); page.wait_for_selector(".v-result.bad"); page.set_input_files(".v-check", right); page.wait_for_selector(".v-result.ok"); ok("buyer can tell the right file from a wrong one")
    shot("07-buyer-checks"); step("Release payment"); tag("Completed"); ok("released"); shot("08-completed")

    # ---------- 2. a dispute, ruled by the arbiter ----------
    fund("Data feed"); deliver("2"); deals_as(BUYER)
    page.wait_for_selector(f"{NEWEST} .agent .bad:text-is('dispute')")
    press("Dispute"); page.wait_for_selector("#status .bad"); ok("a dispute needs a reason: " + page.inner_text("#status"))
    page.fill(f"{NEWEST} textarea", "Only 2 of the 4 feeds work <b>x</b>"); step("Dispute"); tag("In dispute")
    deals_as(ARBITER); page.wait_for_selector("text=Wait for the seller's side"); assert page.locator("button:has-text('Rule for')").count() == 0; ok("arbiter waits for the seller")
    deals_as(SELLER); page.fill(f"{NEWEST} textarea", "The other two were delayed"); shot("09-seller-answers"); step("Send my answer")
    deals_as(ARBITER); page.wait_for_selector("text=The other two were delayed"); page.wait_for_selector("text=Only 2 of the 4 feeds work <b>x</b>")
    assert page.is_visible("#filter-arbiter"); shot("10-arbiter"); step("Rule for the buyer"); tag("Resolved"); ok("arbiter saw both sides and ruled")

    # ---------- 3. ways out ----------
    deals_as(BUYER); open_deal("Declined job"); deals_as(SELLER); step("Decline"); tag("Cancelled"); ok("seller declined")
    deals_as(BUYER); open_deal("Changed my mind"); step("Cancel deal"); tag("Cancelled"); ok("buyer cancelled before paying")
    deals_as(BUYER); open_deal("Forgotten offer"); later(8 * DAY); deals_as(BUYER); step("Clear expired offer"); tag("Cancelled"); ok("expired offer cleared")
    fund("Cannot do it"); deals_as(SELLER); step("Refund buyer"); tag("Refunded"); ok("seller refunded")
    fund("Never delivered"); later(8 * DAY); deals_as(BUYER); step("Take my money back"); tag("Refunded"); ok("buyer took the money back after a missed delivery")
    fund("Silent buyer"); deliver(); later(8 * DAY); deals_as(SELLER); step("Collect payment"); tag("Completed"); ok("seller collected from a silent buyer")
    fund("Silent arbiter"); deliver(); deals_as(BUYER); page.fill(f"{NEWEST} textarea", "Wrong files"); step("Dispute"); later(5 * DAY)
    deals_as(BUYER); step("Claim even split"); tag("Resolved"); ok("even split after a silent arbiter")

    # ---------- 4. the server goes down ----------
    fund("Server down job"); before = list(errors)
    urllib.request.urlopen(SERVER + "/__down").read()
    deals_as(BUYER); page.wait_for_selector("text=The Imshubs server is not answering"); page.wait_for_selector("text=Server down job"); shot("11-server-down")
    step("Release anyway"); tag("Completed"); ok("server down: deals read from the chain, terms from this browser, payment released")
    urllib.request.urlopen(SERVER + "/__up").read(); errors[:] = before; deals_as(BUYER)

    # ---------- 5. profile, developers, wallet ----------
    page.click("nav [data-tab=discover]"); page.fill("#q", SELLER); page.click("#search button"); page.wait_for_selector("#card .timeline li")
    record = page.inner_text("#card dl.record").replace("\n", " "); shot("12-profile"); ok("seller record: " + record)
    assert "Not delivered 1" in " ".join(record.split()) and "Disputes lost 1" in " ".join(record.split())
    page.fill("#q", "nobodyhasthisname"); page.click("#search button"); page.wait_for_selector("text=No member name contains"); ok("search with no match is explained")
    page.click("nav [data-tab=build]"); shot("13-developers")
    # A wallet that never answers must not trap the person in the dialog.
    current["account"] = BUYER; page.reload()
    page.evaluate("const r = window.ethereum.request; window.ethereum.request = (a) => a.method === 'personal_sign' ? new Promise(() => {}) : r.call(window.ethereum, a); null")
    page.click("#connect"); page.wait_for_function("document.getElementById('connect').textContent.includes('amaka')"); page.click("nav [data-tab=deals]")
    page.fill("#d-seller", SELLER); page.fill("#d-item", "stuck test"); page.fill("#d-qty", "1"); page.fill("#d-days", "3"); page.fill("#d-amt", "0.001")
    page.click("#newdeal button"); page.click("#modal-confirm"); page.wait_for_selector("#m-result:has-text('Still waiting')", timeout=40000)
    page.click("#m-cancel"); page.wait_for_selector("#modal", state="hidden"); ok("stuck wallet: a way out appears and works")
    connect_as(BUYER)
    if page.is_hidden("#wallet-menu"): page.click("#connect")
    page.wait_for_selector("#wallet-menu:not([hidden])"); page.click("#wm-disconnect")
    page.wait_for_function("document.getElementById('connect').textContent === 'Connect wallet'"); ok("disconnected")

    # ---------- 6. phone: nothing may run off the side of the screen ----------
    phone = new_page(browser, 390, 844, SELLER); phone.click("#connect"); phone.wait_for_function("document.getElementById('connect').textContent.includes('tunde')")
    # Phones differ in font width, so this is checked with a wide font too.
    phone.add_style_tag(content="body, button { font-family: 'DejaVu Sans', Verdana, sans-serif !important; }") if not SHOTS else None
    for name in ["discover", "account", "deals", "build"]:
        phone.click(f"nav [data-tab={name}]"); phone.wait_for_timeout(1200); shot(f"phone-{name}", phone)
        wide = phone.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
        assert wide <= 0, f"{name} is {wide}px too wide on a phone"
        cut = phone.evaluate("[...document.querySelectorAll('nav button')].filter((b) => b.getBoundingClientRect().right > innerWidth).length")
        assert cut == 0, "a menu item is cut off on a phone"
    ok("no page is too wide on a phone")
    browser.close()

errors = [e for e in errors if "favicon" not in e]
if errors: print("CONSOLE ERRORS:", errors); sys.exit(1)
print("ALL BROWSER CHECKS PASSED, no console errors")
