"""Run with .venv/bin/python tests/engine-browser.py URL against an assembled atlas."""
import sys
from playwright.sync_api import sync_playwright


def exercise(browser, url, mobile):
    page = browser.new_page(
        viewport=dict(width=390, height=844) if mobile else dict(width=960, height=600),
        service_workers="block", is_mobile=mobile, has_touch=mobile, device_scale_factor=2 if mobile else 1,
    )
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" or "INVALID_" in m.text else None)
    page.add_init_script("""
      Object.defineProperty(navigator, 'clipboard', {value:{writeText: async url=>window.copied=url}});
      window.readbacks = 0;
      const gl = WebGL2RenderingContext.prototype, read = gl.readPixels;
      gl.readPixels = function(...args) {
        if (document.body?.classList.contains('ready')) window.readbacks++;
        return read.apply(this,args);
      };
      window.switches=[];
      addEventListener('atlas-switch', () => switches.push(history.state.map));
    """)

    def visit(suffix):
        page.goto(url + suffix, wait_until="commit")
        page.wait_for_selector("body.ready")

    def burst(button, n):
        page.evaluate("([id,n])=>{for(let i=0;i<n;i++)document.getElementById(id).click()}", [button, n])

    def wait_map(prefix):
        page.wait_for_function("key=>history.state?.map?.startsWith(key)", arg=prefix)

    def camera():
        page.locator("#search-toggle").click()
        page.locator("#share-place").click()
        result = page.evaluate("Object.fromEntries(new URL(copied).searchParams)")
        page.keyboard.press("Escape")
        return result

    visit("")
    assert page.evaluate("performance.getEntriesByName('map-ready')[0].detail") == dict(e=423580,n=4591460,h=5200)
    assert page.evaluate("performance.getEntriesByType('resource').every(e=>!e.name.includes('cat.pack'))")
    assert camera() == dict(x='8188', z='6088', h='5200')
    burst("further", 4)
    page.wait_for_timeout(500)
    assert camera()['h'] == '6500'
    burst("closer", 1)
    page.wait_for_timeout(500)
    assert camera()['h'] == '3250'
    page.locator("#whole").click()
    page.wait_for_timeout(500)
    assert camera() == dict(x='8188', z='6088', h='5200')
    assert page.evaluate("window.readbacks") == 0
    # Hold the geometry while the user zooms the opening image.
    pending = []
    page.route("**/first/centre-*", lambda route: pending.append(route))
    page.goto(url, wait_until="commit")
    page.wait_for_selector("#loader.country img")
    page.wait_for_function("performance.getEntriesByName('map-controls').length")
    burst("further", 1)
    page.wait_for_timeout(350)
    assert page.evaluate("new DOMMatrix(getComputedStyle(document.querySelector('#loader.country img')).transform).a") == 1
    pending[0].continue_()
    page.wait_for_selector("body.ready")
    assert camera()['h'] == '6500'
    page.unroute("**/first/centre-*")
    visit("?map=081017&x=4020&z=1423&h=2700#daurada")
    page.wait_for_function("performance.getEntriesByName('atlas-neighbour').some(e=>e.detail==='080193')")
    page.keyboard.press("2")
    page.wait_for_function("location.hash!=='#daurada'")
    page.mouse.move(300, 300)
    page.mouse.down()
    page.mouse.move(24, 300, steps=6)
    page.mouse.up()
    wait_map("080193")
    visit("?map=080193&x=14100&z=11100&h=6400#posta-de-foc")
    page.wait_for_function("performance.getEntriesByType('resource').some(e=>e.name.includes('towns.bin'))")
    page.wait_for_timeout(1500)
    assert page.evaluate("history.state.map==='080193' && location.hash==='#posta-de-foc' && !switches.length")
    # Force the binary lookup to arrive first, leaving the town names pending.
    delayed = []
    page.route("**/towns.json", lambda route: delayed.append(route))
    suffix = "?map=081136&x=4910&z=4820&h=1500#daurada-mati"
    visit(suffix)
    page.wait_for_function("performance.getEntriesByType('resource').some(e=>e.name.includes('towns.bin'))")
    page.wait_for_timeout(600)
    assert delayed
    delayed[0].continue_()
    page.wait_for_function("performance.getEntriesByType('resource').some(e=>e.name.endsWith('towns.json'))")
    page.wait_for_timeout(500)
    assert page.url.endswith(suffix) and page.evaluate("!switches.length"), page.url
    page.locator("#whole").click()
    wait_map("082055")
    assert camera() == dict(x='8188', z='6088', h='5200')
    assert not errors, errors
    print("OK", "mobile" if mobile else "desktop", flush=True)
    page.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--enable-unsafe-swiftshader"])
        for mobile in [False, True]:
            exercise(browser, sys.argv[1].rstrip("/") + "/", mobile)
        browser.close()
