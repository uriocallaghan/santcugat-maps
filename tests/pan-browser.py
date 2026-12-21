"""Desplaçament entre municipis sense sincronitzar la GPU. Ús: python tests/pan-browser.py URL"""
import sys
from playwright.sync_api import sync_playwright


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", args=["--use-angle=metal", "--enable-gpu"])
    page = browser.new_page(viewport=dict(width=1280, height=800), device_scale_factor=2,
                            service_workers="block")
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.add_init_script("""
      Object.defineProperty(navigator,'webdriver',{get:()=>false});
      document.hasFocus=()=>true;
      const gl=WebGL2RenderingContext.prototype, source=gl.shaderSource;
      const shaders=new WeakSet(), copies=new WeakSet();
      gl.shaderSource=function(s,code){
        if(code.includes('writeMask')) shaders.add(s);
        return source.call(this,s,code);
      };
      const attach=gl.attachShader;
      gl.attachShader=function(p,s){
        if(shaders.has(s)) copies.add(p);
        return attach.call(this,p,s);
      };
      const get=gl.getProgramParameter;
      const use=gl.useProgram, check=gl.checkFramebufferStatus;
      let copying=false;
      window.links=0;
      window.checks=0;
      gl.useProgram=function(p){
        copying=copies.has(p);
        return use.call(this,p);
      };
      gl.checkFramebufferStatus=function(target){
        if(copying) checks++;
        return check.call(this,target);
      };
      gl.getProgramParameter=function(p,key){
        if(key===this.LINK_STATUS && copies.has(p)) links++;
        return get.call(this,p,key);
      };
    """)
    page.goto(sys.argv[1].rstrip("/") + "/", wait_until="domcontentloaded")
    page.wait_for_selector("body.ready")
    page.wait_for_function("performance.getEntriesByName('atlas-neighbour').length > 0")
    page.mouse.move(280, 395)
    page.mouse.down()
    page.mouse.move(1010, 395, steps=60)
    page.mouse.up()
    page.wait_for_function("performance.getEntriesByName('atlas-neighbour').length >= 2")
    towns, links, checks = page.evaluate(
        "[performance.getEntriesByName('atlas-neighbour').map(e=>e.detail), links, checks]")
    browser.close()
    assert not errors, errors
    assert links == 1, (towns, links)
    assert checks == 0, (towns, checks)
    print("OK", towns, links, checks)
