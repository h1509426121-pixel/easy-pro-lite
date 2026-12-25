"""Regression: the native shell sees each valid gate screen as loaded, without starting StoreProvider."""
import asyncio, os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from pathlib import Path
from playwright.async_api import async_playwright

BRIDGE = """window.readyCount=0; window.writeCount=0; window.fetchCount=0;
window.EasyProShell={markReady(){window.readyCount++}};
const save=Storage.prototype.setItem, del=Storage.prototype.removeItem, fetch0=window.fetch;
Storage.prototype.setItem=function(...a){window.writeCount++;return save.apply(this,a)};
Storage.prototype.removeItem=function(...a){window.writeCount++;return del.apply(this,a)};
window.fetch=function(...a){window.fetchCount++;return fetch0.apply(this,a)};"""

async def run():
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(SimpleHTTPRequestHandler,directory=str(Path(__file__).resolve().parent.parent/"dist")))
    Thread(target=server.serve_forever,daemon=True).start()
    base=f"http://127.0.0.1:{server.server_port}/"
    async def test_gate(page, title):
        await page.get_by_role("heading",name=title).wait_for(timeout=10000)
        await page.wait_for_function("readyCount===1",timeout=3000)
        assert await page.evaluate("[writeCount,fetchCount]")==[0,0], title
        assert await page.evaluate("readyCount")==1
    async def context(browser):
        ctx=await browser.new_context()
        await ctx.add_init_script(BRIDGE)
        await ctx.route("**/*",lambda r:r.continue_() if r.request.url.startswith(base) else r.abort())
        return ctx
    try:
        async with async_playwright() as pw:
            browser=await pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),args=["--no-sandbox"])
            ctx=await context(browser)
            a=await ctx.new_page();await a.goto(base)
            await a.get_by_role("button",name="平板杠铃卧推，记一组").wait_for()
            b=await ctx.new_page();await b.goto(base)
            await test_gate(b,"已在另一个页面打开")
            await ctx.close()
            for setup,title in [
              ("Object.defineProperty(navigator,'locks',{value:undefined})","此浏览器仅支持单页使用"),
              ("Object.defineProperty(navigator,'locks',{value:{request:()=>Promise.reject(new Error('denied'))}})","暂时无法取得写入权限"),
            ]:
                ctx=await context(browser);await ctx.add_init_script(setup)
                page=await ctx.new_page();await page.goto(base);await test_gate(page,title)
                await ctx.close()
            await browser.close()
            print("PASS: all three blocked/legacy screens signal native readiness once, zero local writes/fetches.")
    finally: server.shutdown()

if __name__=='__main__':asyncio.run(run())
