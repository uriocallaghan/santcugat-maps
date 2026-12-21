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
    # Retenim una petició de detall fins que la càmera torna a l'illot.
    # Les captures inicial i final soles no detectaven el flaix intermedi.
    page.add_init_script("""
      window.shoreTrace = {hold:false, disabled:0, seen:false, changes:[]};
      const trace = window.shoreTrace;
      const gl = WebGL2RenderingContext.prototype, locate = gl.getUniformLocation,
            upload = gl.uniform4f, tags = new Map(), send = Worker.prototype.postMessage;
      gl.getUniformLocation = function(p, name) {
        const loc = locate.call(this,p,name);
        if(loc && (name==='uShore' || name==='uNearShore')) tags.set(loc,name);
        return loc;
      };
      gl.uniform4f = function(loc,x,y,z,step) {
        if(tags.get(loc)==='uShore') {
          if(z>0) trace.seen=true;
          else if(trace.hold) trace.disabled++;
        }
        if(trace.hold && tags.get(loc)==='uNearShore') trace.changes.push(step);
        return upload.call(this,loc,x,y,z,step);
      };
      Worker.prototype.postMessage = function(...args) {
        if(trace.hold && args[0]?.box?.step && !args[0].bytes && !trace.release) {
          trace.release = () => send.apply(this,args);
          return;
        }
        return send.apply(this,args);
      };
    """)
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
    page.wait_for_function("shoreTrace.seen")
    page.evaluate("shoreTrace.hold=true")
    for delta in (120, -120):
        page.evaluate(
            """delta => {
              const canvas = document.querySelector('canvas');
              for(let i=0;i<6;i++) canvas.dispatchEvent(new WheelEvent('wheel',{
                clientX:innerWidth/2, clientY:innerHeight/2, deltaY:delta, cancelable:true
              }));
            }""",
            delta,
        )
        page.wait_for_timeout(600)
        if delta > 0:
            page.wait_for_function("!!shoreTrace.release")
            # L'illot continua visible al centre fins i tot sense el paquet nou.
            im = Image.open(BytesIO(page.screenshot(scale="css"))).convert("RGB")
            r, _, b = ImageStat.Stat(
                im.crop((w // 2 - 2, h // 2 - 2, w // 2 + 2, h // 2 + 2))
            ).mean
            assert r > b + 15, (r, b)
    page.evaluate("shoreTrace.release()")
    check()
    assert page.evaluate("shoreTrace.disabled===0 && !shoreTrace.changes.length"), (
        page.evaluate("shoreTrace.changes")
    )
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
