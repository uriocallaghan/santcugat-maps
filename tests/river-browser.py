"""Comprova la textura a banda i banda de l'Ebre. Ús: python tests/river-browser.py URL"""
import sys
from io import BytesIO
from PIL import Image, ImageStat
from playwright.sync_api import sync_playwright


def exercise(browser, url, mobile):
    width, height, zoom = (390, 844, 600) if mobile else (660, 500, 340)
    page = browser.new_page(viewport=dict(width=width, height=height),
                            is_mobile=mobile, has_touch=mobile, service_workers="block",
                            device_scale_factor=2 if mobile else 1)
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.goto(f"{url}/?map=431554&x=24481&z=18736&h={zoom}#daurada", wait_until="commit")
    page.wait_for_selector("body.ready")
    page.wait_for_function("window.__ready")
    page.add_style_tag(content="body>:not(#scene){visibility:hidden!important}")
    page.wait_for_timeout(800)
    im = Image.open(BytesIO(page.screenshot(scale="css"))).convert("L")
    # El fons antic tenia una desviació inferior a 1 nivell de gris
    # a les dues ribes. Mostregem finestres d'uns 10 m lluny dels ponts.
    scale = height / (.461736 * zoom)
    def contrast(dx):
        x, y = width / 2 + dx * scale, height / 2 - 2 * scale
        r = 5 * scale
        return ImageStat.Stat(im.crop((x-r, y-r, x+r, y+r))).stddev[0]
    samples = [round(contrast(x), 2) for x in (-40, 0, 40)]
    assert min(samples) > 2.5, samples
    # A més d’1,6 m per píxel de pantalla el corrent deixa d’animar-se,
    # però el llit ha de conservar la textura visible a la mateixa posició.
    far = 3900 if mobile else 2200
    page.goto(f"{url}/?map=431554&x=24481&z=18736&h={far}#daurada", wait_until="commit")
    page.wait_for_selector("body.ready")
    page.wait_for_function("window.__ready")
    page.add_style_tag(content="body>:not(#scene){visibility:hidden!important}")
    page.wait_for_timeout(650)
    im = Image.open(BytesIO(page.screenshot(scale="css"))).convert("L")
    cx, cy = width//2, height//2
    distant = ImageStat.Stat(im.crop((cx-10, cy-10, cx+10, cy+10))).stddev[0]
    assert distant > 2.5, distant
    samples.append(round(distant, 2))
    assert not errors, errors
    print("OK", "mobile" if mobile else "desktop", samples, flush=True)
    page.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--enable-unsafe-swiftshader"])
        for mobile in [False, True]:
            exercise(browser, sys.argv[1].rstrip("/"), mobile)
        browser.close()
