"""Comprova la cerca directa i els gestos. Ús: python tests/input-browser.py URL"""
import sys
from urllib.parse import parse_qs, urlparse
from playwright.sync_api import sync_playwright


def exercise(browser, url, mobile):
    w, h = (390, 844) if mobile else (960, 600)
    page = browser.new_page(viewport=dict(width=w, height=h), has_touch=mobile,
                            is_mobile=mobile, service_workers="block")
    page.add_init_script("Object.defineProperty(navigator,'clipboard',{value:{writeText:async u=>window.link=u}})")
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(url + "/?map=082055&x=8188&z=6088&h=2400#daurada", wait_until="commit")
    page.wait_for_selector("body.ready")
    page.wait_for_function("window.__ready")
    field = page.locator("#municipality")
    page.keyboard.press("Space")
    page.keyboard.press("Control+c")
    assert page.evaluate("document.querySelector('#map-search').inert && !document.body.classList.contains('picker-on')")
    page.keyboard.press(".")
    page.wait_for_selector("#compare .a")
    assert page.evaluate("document.querySelector('#map-search').inert")
    page.keyboard.press(".")
    assert not page.locator("#compare").count()
    page.keyboard.press(".")
    page.keyboard.press("Escape")
    assert not page.locator("#compare").count()
    for key, style in [("2", "campanya"), ("3", "daurada-mati"), ("4", "posta-de-foc"), ("1", "daurada")]:
        page.keyboard.press(key)
        assert page.url.endswith("#" + style) and page.evaluate("document.querySelector('#map-search').inert")
    page.keyboard.type("Sant21")
    assert field.input_value() == "Sant" and page.url.endswith("#daurada")
    page.keyboard.press("Escape")
    for term in ["c", "5", "St. Cugat", "Sant Cugat", "Caldes de Montbui"]:
        page.keyboard.type(term)
        assert field.input_value() == term and field.evaluate("e=>e===document.activeElement")
        assert page.url.endswith("#daurada")
        if term.startswith("Caldes"):
            page.wait_for_function("document.querySelector('[aria-selected=true]')?.textContent.includes('Caldes de Montbui')")
        page.keyboard.press("Escape")

    def camera():
        page.locator("#search-toggle").click()
        page.locator("#share-place").click()
        params = parse_qs(urlparse(page.evaluate("link")).query)
        page.keyboard.press("Escape")
        return tuple(float(params[k][0]) for k in ("x", "z", "h"))

    start = camera()
    assert start == (8188, 6088, 2400), start
    if mobile:
        cdp = page.context.new_cdp_session(page)
        def fingers(kind, x, y, r):
            cdp.send("Input.dispatchTouchEvent", dict(type=kind, touchPoints=[
                dict(x=x-r, y=y, id=1), dict(x=x+r, y=y, id=2)]))
        fingers("touchStart", w//2, h//2, 45)
        fingers("touchMove", w//2+30, h//2+20, 45)
        fingers("touchMove", w//2+30, h//2+20, 90)
        cdp.send("Input.dispatchTouchEvent", dict(type="touchEnd", touchPoints=[]))
        x, z, zoom = camera()
        assert abs(zoom-1200) <= 1 and (x,z) == start[:2], (x,z,zoom)
    else:
        page.mouse.move(w//2, h//2)
        page.mouse.wheel(30, 20)
        page.wait_for_timeout(250)
        x, z, zoom = camera()
        assert zoom > start[2] and (x,z) == start[:2], (x,z,zoom)
        page.locator('#scene').dispatch_event('wheel',dict(deltaX=60,deltaY=0,clientX=480,clientY=300))
        assert camera() == (x,z,zoom)
        page.locator('#scene').dispatch_event('wheel',dict(ctrlKey=True,deltaY=-30,clientX=480,clientY=300))
        a, b, zoom = camera()
        assert (a,b) == (x,z) and zoom < 2400, (a,b,zoom)
    page.keyboard.type("Girona")
    page.keyboard.press("Enter")
    page.wait_for_function("history.state?.map==='170792' && window.__ready")
    assert not errors, errors
    print("OK", "mobile" if mobile else "desktop", x,z,zoom,flush=True)
    page.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--enable-unsafe-swiftshader"])
        for mobile in [False, True]:
            exercise(browser, sys.argv[1].rstrip("/"), mobile)
        browser.close()
