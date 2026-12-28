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
    def shot(name, target=None, whole=True):
        if not SHOTS: return
        target = target or page
        target.wait_for_timeout(300); target.screenshot(path=f"/tmp/shots/{name}.png", full_page=whole)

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
        page.fill("#d-other", value); page.wait_for_selector(f"#d-other-check.{cls}:has-text('{text}')")
    seller_check("tunde", "good", "Verified member"); shot("04-new-deal"); ok("name found through the Profile contract when ENS cannot answer")
    seller_check("nobody.imshubs.eth", "bad"); seller_check("0x000000000000000000000000000000000000dEaD", "warn"); ok("unknown sellers are flagged")
    page.wait_for_selector("#d-amt-hint:has-text('Between')"); ok("limits: " + page.inner_text("#d-amt-hint"))

    def write_terms(other, item, done="Covers four regions and opens as a PDF", proof="The final file"):
        for box, value in {"#d-other": other, "#d-item": item, "#d-done": done, "#d-proof": proof, "#d-rev": "1", "#d-qty": "4", "#d-days": "7", "#d-amt": "0.005"}.items(): page.fill(box, value)
    def open_deal(item):
        write_terms(SELLER, item)
        page.click("#d-open"); page.wait_for_selector("#modal:not([hidden])")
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
        else: page.fill(f"{NEWEST} .v-note", "https://example.com/files")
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
    deals_as(SELLER); page.fill(f"{NEWEST} .v-qty", "4"); press("Mark as delivered"); page.wait_for_selector("#status .bad:has-text('Add the proof')"); ok("a delivery needs the proof the terms ask for")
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

    # ---------- 4. the seller writes the offer, terms change, templates and the policy ----------
    deals_as(SELLER); page.click("#d-role [data-role=seller]"); page.select_option("#d-template", "design")
    page.fill("#d-other", BUYER); page.fill("#d-amt", "0.005"); page.click("#d-open"); page.wait_for_selector("#status .bad:has-text('Fill in every blank')"); shot("14-template"); ok("a template blank cannot be left in the terms")
    write_terms(BUYER, "Logo design", done="A blue logo that opens as SVG and PNG", proof="The SVG and PNG files")
    page.click("#d-open"); page.wait_for_selector("#modal:not([hidden])"); shot("15-confirm-offer"); confirm(); tag("Waiting for payment"); ok("a seller sent and confirmed an offer in one go")
    deals_as(BUYER); page.wait_for_selector("text=The seller sent you this offer"); shot("16-buyer-reads-offer")
    page.click(f"{NEWEST} .v-policy"); page.wait_for_selector("#modal .policy:has-text('The terms written on a deal decide')"); page.click("#modal-confirm"); page.wait_for_selector("#modal", state="hidden"); ok("the policy both sides accept can be read")
    old = page.get_attribute(f"{NEWEST} .deal-head >> xpath=..", "data-deal")
    press("Suggest changes"); page.wait_for_selector("#d-replacing:not([hidden])"); assert page.input_value("#d-done") == "A blue logo that opens as SVG and PNG"
    page.fill("#d-amt", "0.004"); page.wait_for_selector("#d-other-check.good"); page.click("#d-open"); page.wait_for_selector("#modal:not([hidden])"); confirm(); tag("Waiting for seller")
    page.wait_for_selector(f"#deal-list [data-deal='{old}'] .tag:text-is('Cancelled')"); page.wait_for_selector(f"{NEWEST} dd:text-is('Deal #{old}')"); ok("changed terms opened a new deal and cancelled the old one")
    deals_as(SELLER); step("Accept deal"); tag("Waiting for payment"); deals_as(BUYER); step("Fund 0.004 ETH into escrow"); tag("Waiting for delivery"); ok("and it carries on as usual")

    # ---------- 5. a platform whose arbiter is a jury ----------
    def server(path): urllib.request.urlopen(SERVER + path).read()
    def jury_dispute(item):
        fund(item); deals_as(BUYER); page.wait_for_selector(f"{NEWEST} dd:has-text('Kleros jury')"); page.wait_for_selector(f"{NEWEST} dd:has-text('16.2% of this deal')")
        deliver(); deals_as(BUYER); page.fill(f"{NEWEST} textarea", "The logo is red, not blue"); step("Dispute"); tag("In dispute")
    server("/__jury"); jury_dispute("Blue logo"); ok("a jury deal shows the fee, its share of the deal, and that the choice is theirs")
    assert page.locator("button:text-is('Send to jury')").count() == 0; ok("the case waits for the seller's side")
    deals_as(SELLER); page.fill(f"{NEWEST} textarea", "The terms never said blue"); step("Send my answer"); page.wait_for_selector(f"{NEWEST} button:text-is('Send to jury')")
    deals_as(BUYER); shot("19-jury-ready"); page.fill(f"{NEWEST} textarea", "See https://example.com/logo <b>x</b>"); press("Send to jury")
    page.wait_for_selector("#modal:not([hidden]) #m-rows:has-text('0.00081 ETH')"); assert page.locator("#m-rows .bad:text-is('Missing')").count() == 0
    assert "3 jurors" in page.inner_text("#m-what"); shot("20-jury-confirm", None, False)
    page.click("#modal .case summary"); page.wait_for_selector("#modal .case .policy:has-text('The terms never said blue')"); assert page.locator("#modal .case b").count() == 0; shot("21-jury-evidence", None, False)
    page.set_viewport_size({"width": 390, "height": 844}); shot("phone-jury", None, False)
    for box in ("document.documentElement", "document.querySelector('#modal > *')"): assert page.evaluate(f"{box}.scrollWidth - {box}.clientWidth") <= 0, "the jury dialog is too wide on a phone"
    page.set_viewport_size({"width": 1280, "height": 900})
    ok(confirm()); page.wait_for_selector(f"{NEWEST} .guide:has-text('with the jury')"); assert page.locator(f"{NEWEST} button:text-is('Send to jury')").count() == 0; shot("22-with-jury")
    deals_as(SELLER); page.wait_for_selector(f"{NEWEST} .guide:has-text('with the jury')"); ok("both sides see that the case is with the jury")
    server("/__rule/0/1"); deals_as(BUYER); page.wait_for_selector(f"{NEWEST} .guide:has-text('The jury has decided')"); shot("23-jury-decided"); step("Carry out the ruling"); tag("Resolved"); ok("the jury decided and the buyer carried out the ruling")
    jury_dispute("Red logo"); later(2 * DAY); deals_as(BUYER); step("Send to jury"); server("/__rule/1/0"); deals_as(SELLER); step("Carry out the ruling"); deals_as(BUYER)
    page.wait_for_selector(f"{NEWEST} .guide:has-text('could not decide')"); assert page.locator(f"{NEWEST} button:text-is('Claim even split')").count() == 0
    later(4 * DAY); deals_as(BUYER); step("Claim even split"); tag("Resolved"); ok("a silent seller cannot block the jury, and no decision ends in an even split")
    server("/__person"); fund("Back to a person"); deals_as(BUYER); assert page.locator(f"{NEWEST} dd:has-text('Kleros jury')").count() == 0; ok("a deal with a person as arbiter looks as before")

    # ---------- 6. the server goes down ----------
    fund("Server down job"); before = list(errors)
    urllib.request.urlopen(SERVER + "/__down").read()
    deals_as(BUYER); page.wait_for_selector("text=The Imshubs server is not answering"); page.wait_for_selector("text=Server down job"); shot("11-server-down")
    step("Release anyway"); tag("Completed"); ok("server down: deals read from the chain, terms from this browser, payment released")
    urllib.request.urlopen(SERVER + "/__up").read(); errors[:] = before; deals_as(BUYER)

    # ---------- 7. profile, developers, wallet ----------
    page.click("nav [data-tab=discover]"); page.fill("#q", SELLER); page.click("#search button"); page.wait_for_selector("#card .timeline li")
    record = page.inner_text("#card dl.record").replace("\n", " "); shot("12-profile"); ok("seller record: " + record)
    assert "Not delivered 1" in " ".join(record.split()) and "Disputes lost 2" in " ".join(record.split())
    page.fill("#q", "nobodyhasthisname"); page.click("#search button"); page.wait_for_selector("text=No member name contains"); ok("search with no match is explained")
    page.click("nav [data-tab=build]"); shot("13-developers")
    # A wallet that never answers must not trap the person in the dialog.
    current["account"] = BUYER; page.reload()
    page.evaluate("const r = window.ethereum.request; window.ethereum.request = (a) => a.method === 'personal_sign' ? new Promise(() => {}) : r.call(window.ethereum, a); null")
    page.click("#connect"); page.wait_for_function("document.getElementById('connect').textContent.includes('amaka')"); page.click("nav [data-tab=deals]")
    write_terms(SELLER, "stuck test")
    page.click("#d-open"); page.click("#modal-confirm"); page.wait_for_selector("#m-result:has-text('Still waiting')", timeout=40000)
    page.click("#m-cancel"); page.wait_for_selector("#modal", state="hidden"); ok("stuck wallet: a way out appears and works")
    connect_as(BUYER)
    if page.is_hidden("#wallet-menu"): page.click("#connect")
    page.wait_for_selector("#wallet-menu:not([hidden])"); page.click("#wm-disconnect")
    page.wait_for_function("document.getElementById('connect').textContent === 'Connect wallet'"); ok("disconnected")

    # The home page with members: the example at the top is always the first demo account.
    home = new_page(browser)
    with urllib.request.urlopen(APP + "config.json") as r: config = {**json.load(r), "demoMembers": ["tunde.imshubs.eth", "amaka.imshubs.eth"]}
    home.route("**/config.json", lambda route: route.fulfill(json=config)); home.reload()
    home.wait_for_selector("#hero-card:not([hidden]):has-text('tunde')"); home.wait_for_selector("#directory .member .score >> nth=1"); shot("18-home-members", home)
    assert home.locator("#hero-card .avatar.drawn svg").count() == 1; home.close(); ok("home shows the chosen member and its avatar")

    # ---------- 8. see it move: no wallet, one record, two platforms ----------
    move = new_page(browser); assert move.is_visible("#see-it-move"); move.click("#see-it-move"); move.wait_for_url("**/move.html")
    move.click("#site-b [data-connect]"); move.wait_for_selector("#site-b .locked:has-text('Needs 1 completed job')"); ok("a new visitor is unknown to Platform B, and its bigger job is locked")
    move.evaluate("localStorage.clear()"); move.reload(); move.wait_for_selector("#site-a [data-connect]:not([disabled])")
    move.click("#site-a [data-connect]"); assert move.locator("#site-a [data-result]:not([disabled])").count() == 0; ok("nothing can be reported before the visitor allows it")
    move.click("#site-a [data-allow]"); move.click("#site-a [data-job=logo][data-result=delivered]"); move.wait_for_selector("#ledger .timeline li:has-text('Design a logo')")
    assert move.is_hidden("#after"); move.click("#site-b [data-connect]"); move.wait_for_selector("#site-b .hello:has-text('including work on Platform A')"); assert move.locator("#site-b .locked").count() == 0
    assert move.is_visible("#after"); shot("17-see-it-move", move); ok("Platform B knows the record from Platform A and unlocks its bigger job")
    move.click("#site-a [data-job=flyer][data-result=missed]"); move.wait_for_selector("#site-b .locked"); move.wait_for_selector("#site-b .hello:has-text('1 job not delivered')"); ok("a missed job on Platform A follows the visitor too")
    move.reload(); move.wait_for_selector("#ledger .timeline li >> nth=1"); ok("the record is still there after a reload")
    move.click("#restart"); move.wait_for_selector("#ledger .hint:has-text('Empty')"); ok("a visitor can start again with a new wallet"); move.close()

    # ---------- 9. phone: nothing may run off the side of the screen ----------
    phone = new_page(browser, 390, 844, SELLER); phone.click("#connect"); phone.wait_for_function("document.getElementById('connect').textContent.includes('tunde')")
    # Phones differ in font width, so this is checked with a wide font too.
    phone.add_style_tag(content="body, button { font-family: 'DejaVu Sans', Verdana, sans-serif !important; }") if not SHOTS else None
    for name in ["discover", "account", "deals", "build"]:
        phone.click(f"nav [data-tab={name}]"); phone.wait_for_timeout(1200); shot(f"phone-{name}", phone)
        wide = phone.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
        assert wide <= 0, f"{name} is {wide}px too wide on a phone"
        cut = phone.evaluate("[...document.querySelectorAll('nav button')].filter((b) => b.getBoundingClientRect().right > innerWidth).length")
        assert cut == 0, "a menu item is cut off on a phone"
    phone.goto(APP + "move.html"); phone.wait_for_selector("#site-a [data-connect]:not([disabled])")
    phone.add_style_tag(content="body, button { font-family: 'DejaVu Sans', Verdana, sans-serif !important; }") if not SHOTS else None
    phone.click("#site-a [data-connect]"); phone.click("#site-b [data-connect]"); shot("phone-move", phone)
    assert phone.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth") <= 0, "the demo is too wide on a phone"
    ok("no page is too wide on a phone")
    browser.close()

errors = [e for e in errors if "favicon" not in e]
if errors: print("CONSOLE ERRORS:", errors); sys.exit(1)
print("ALL BROWSER CHECKS PASSED, no console errors")
