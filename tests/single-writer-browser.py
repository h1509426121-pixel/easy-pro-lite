"""Run after npm run build: CHROMIUM_PATH=/path/to/chromium python tests/single-writer-browser.py (Playwright)."""
import asyncio, os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from pathlib import Path
from playwright.async_api import async_playwright

async def run():
    static = Path(__file__).resolve().parent.parent / "dist"
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory=str(static)))
    Thread(target=server.serve_forever, daemon=True).start()
    base=f"http://127.0.0.1:{server.server_port}/"
    try:
        async with async_playwright() as pw:
            browser=await pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),args=["--no-sandbox"])
            ctx=await browser.new_context()
            await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(base) else r.abort())
            await ctx.add_init_script("""window.testDiskWrites=0;const save=Storage.prototype.setItem;Storage.prototype.setItem=function(...a){window.testDiskWrites++;return save.apply(this,a)}""")
            a,b=await ctx.new_page(),await ctx.new_page()
            await asyncio.gather(a.goto(base),b.goto(base))
            app='[data-screen="today"] button[aria-label="选择自由加练动作"]:visible, [data-screen="today"] button[aria-label="添加动作"]:visible, section[aria-label="首次训练"] button:text-is("开始训练"):visible'
            first="text=怎么称呼你？"
            blocked='text=已在另一个页面打开'
            for page in (a,b):
                await page.locator(first).or_(page.get_by_text('已在另一个页面打开', exact=True)).wait_for(timeout=6000)
            if not await a.locator(first).count(): a,b=b,a
            assert await a.locator(first).count()==1 and await b.locator(blocked).count()==1
            assert await b.evaluate("testDiskWrites")==0, "Secondary tab performed boot maintenance"
            await b.bring_to_front(); await b.get_by_role('button',name='重新检查').click()
            await b.locator(blocked).wait_for();assert not await b.locator(first).count()
            await a.get_by_label('昵称',exact=True).fill('合成写入测试')
            await a.get_by_role('button',name='开始使用',exact=True).click()
            await a.get_by_role('button',name='自由训练',exact=True).click()
            await a.locator(app).wait_for()
            async def record(page,weight,reps):
                await page.locator(app).click()
                await page.get_by_role('searchbox',name='搜索动作，或输入新动作名称',exact=True).fill('哑铃弯举')
                await page.locator('.movement-picker-body').get_by_role('button',name='哑铃弯举',exact=False).first.click()
                # Generic gym stores the action without a fixed station; inspect
                # field through its existing semantic numeric control.
                await page.get_by_role('spinbutton').first.fill(weight)
                await page.get_by_role('spinbutton',name='次数').fill(reps)
            await record(a,'20','10')
            await a.get_by_role('button',name='保存第1组').click()
            await a.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length===1")
            await a.reload();await a.locator(app).wait_for();await a.close()
            await b.get_by_role('button',name='重新检查').click();await b.locator(app).wait_for()
            assert await b.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets[0].weight")==20
            await record(b,'25','8')
            await b.get_by_role('button',name='保存第2组').click();await b.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length===2")
            await b.goto('about:blank');a=await ctx.new_page();await a.goto(base);await a.locator(app).wait_for()
            await b.go_back();await b.locator(blocked).wait_for()
            await ctx.close()
            c=await browser.new_context()
            await c.route("**/*",lambda r:r.continue_() if r.request.url.startswith(base) else r.abort())
            await c.add_init_script("Object.defineProperty(navigator,'locks',{value:undefined})")
            p=await c.new_page();await p.goto(base);btn=p.get_by_role('button',name='我已关闭其他页面，继续')
            await btn.wait_for()
            assert await p.evaluate("localStorage.getItem('easy-pro-store-v1')")==None
            await btn.click();await p.locator(first).wait_for()
            assert await p.evaluate("localStorage.getItem('easy-pro-store-v1')")==None
            await browser.close()
            print("PASS: simultaneous boot, zero secondary startup writes, background protection, reload, close/retry, two distinct writes preserved, back navigation, unsupported explicit fallback")
    finally: server.shutdown()

if __name__=='__main__':asyncio.run(run())
