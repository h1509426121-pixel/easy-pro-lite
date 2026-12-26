"""Visible, fail-closed account screens must acknowledge the native watchdog.
Only loopback assets and synthetic session values are used; all remote calls
are intercepted and delayed, never sent to a server.
"""
import asyncio
import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from pathlib import Path
from playwright.async_api import async_playwright

SETUP = """window.readyScreens=[];
window.EasyProShell={markReady(){window.readyScreens.push(document.querySelector('#root h1,#root h2')?.textContent || '')}};
localStorage.setItem('easy-pro-v2-account-lease-v1','synthetic-lease');
localStorage.setItem('easy-pro-v2-account-auth-v1',JSON.stringify({tenant:'https://imamiqvdqyhhxbzabnao.supabase.co',lease:'synthetic-lease',user_id:'00000000-0000-4000-8000-000000000001',access_token:'synthetic-test-access',refresh_token:'synthetic-test-refresh',expires_at:Date.now()+3600000}));
"""
async def run():
    server = ThreadingHTTPServer(("127.0.0.1",0),partial(SimpleHTTPRequestHandler,directory=str(Path(__file__).resolve().parents[1]/"dist")))
    Thread(target=server.serve_forever,daemon=True).start()
    base=f"http://127.0.0.1:{server.server_port}/"
    try:
        async with async_playwright() as pw:
            browser=await pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),args=["--no-sandbox"])
            ctx=await browser.new_context()
            await ctx.add_init_script(SETUP)
            pending=asyncio.Event()
            async def route(r):
                if r.request.url.startswith(base): await r.continue_()
                else:
                    await pending.wait()
                    await r.abort()
            await ctx.route("**/*",route)
            page=await ctx.new_page()
            try:
                await page.goto(base,wait_until="domcontentloaded")
                await page.get_by_role("heading",name="正在确认账户").wait_for(timeout=5000)
                await page.wait_for_function("readyScreens.includes('正在确认账户')",timeout=2000)
                assert await page.evaluate("readyScreens.length")==1
                # No writable training store or fallback should begin before the
                # withheld account response is processed.
                assert await page.evaluate("localStorage.getItem('easy-pro-store-v1')") is None
            finally:
                pending.set()
                await ctx.close()
                await browser.close()
            print("PASS: account confirmation renders and marks native ready before network response; no training-store write.")
    finally: server.shutdown()

if __name__=="__main__":asyncio.run(run())
