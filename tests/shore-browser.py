"""Verifica el perfil i la textura dels esculls en un visor compilat. Ús: python tests/shore-browser.py URL"""

import sys
from io import BytesIO

from PIL import Image, ImageStat
from playwright.sync_api import sync_playwright


def exercise(browser, url, mobile):
    w, h = (390, 720) if mobile else (780, 600)
    page = browser.new_page(
        viewport={"width": w, "height": h},
        is_mobile=mobile,
        has_touch=mobile,
        device_scale_factor=2 if mobile else 1,
        service_workers="block",
    )
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.goto(f"{url}/?map=171181&x=4800&z=4740&h=340#daurada", wait_until="commit")
    page.wait_for_function("window.__ready")
    page.wait_for_function(
        "performance.getEntriesByType('resource').some(r=>r.name.includes('/litoral-'))"
    )
    page.add_style_tag(content="body>:not(#scene){visibility:hidden!important}")

    def check():
        page.wait_for_timeout(900)
        image = Image.open(BytesIO(page.screenshot(scale="css"))).convert("RGB")

        # Punt sobre l'illot i dos punts dins l'aigua, a 23 m a banda i banda.
        def sample(dx):
            x = w / 2 + dx * h / (0.461736 * 340)
            y = h / 2
            return ImageStat.Stat(image.crop((x - 6, y - 6, x + 6, y + 6)))

        r, _, b = sample(0).mean
        assert r > b + 22, (r, b)
        assert sample(0).stddev[0] > 4
        for offset in (-23, 23):
            r, _, b = sample(offset).mean
            assert b > r - 8 and b > 40, (offset, r, b)

    check()
    page.mouse.move(w / 2, h / 2)
    for delta in (120, -120):
        for _ in range(5):
            page.mouse.wheel(0, delta)
        page.wait_for_timeout(600)
    check()
    assert (
        page.evaluate(
            "performance.getEntriesByType('resource').filter(r=>r.name.includes('/litoral-')).length"
        )
        == 1
    )
    assert not errors, errors
    print("OK", "mobile" if mobile else "desktop", flush=True)
    page.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(
            channel="chrome", headless=True, args=["--enable-unsafe-swiftshader"]
        )
        for mobile in (False, True):
            exercise(browser, sys.argv[1].rstrip("/"), mobile)
        browser.close()
