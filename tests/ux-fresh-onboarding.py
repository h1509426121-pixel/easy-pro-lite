"""Real browser acceptance: build with VITE_EASY_ACCOUNT_PARTNER_V2=true before running.
CHROMIUM_PATH=/usr/bin/chromium python tests/ux-fresh-onboarding.py
All account/network operations are intercepted; no production data involved.
"""
import json, os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

STORE='easy-pro-store-v1'
BRIDGE="""window.readyCount=0;window.diskWrites=0;
window.EasyProShell={markReady(){window.readyCount++}};
const set0=Storage.prototype.setItem;
Storage.prototype.setItem=function(...a){window.diskWrites++;return set0.apply(this,a)};
"""
def main():
    static=Path(__file__).resolve().parent.parent/'dist'
    server=ThreadingHTTPServer(('127.0.0.1',0),partial(SimpleHTTPRequestHandler,directory=str(static)))
    Thread(target=server.serve_forever,daemon=True).start()
    base=f'http://127.0.0.1:{server.server_port}/'
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH') or None,args=['--no-sandbox'])
            def context(width=375, scheme='light'):
                c=browser.new_context(viewport={'width':width,'height':812},has_touch=True,is_mobile=True,color_scheme=scheme,timezone_id='Asia/Shanghai')
                external=[]
                def route(r):
                    if r.request.url.startswith(base): r.continue_()
                    else: external.append(r.request.url);r.abort()
                c.route('**/*',route)
                c.add_init_script(BRIDGE)
                return c, external
            names=[]
            for width,theme in ((320,'light'),(375,'dark'),(430,'light')):
                c, external=context(width,theme)
                p=c.new_page();p.goto(base)
                expect(p.get_by_role('heading',name='怎么称呼你？')).to_be_visible()
                p.wait_for_function('readyCount===1')
                assert p.evaluate('diskWrites')==0 and not external
                assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")
                expect(p.locator('.welcome-screen')).to_be_visible()
                expect(p.get_by_text('默认每周向维护者发送本设备',exact=False)).to_have_count(0)
                expect(p.get_by_role('button',name='恢复已有记录')).to_have_count(0)
                # Shrinking the available viewport imitates a keyboard. At a
                # short usable height the button stays in reach without overlap.
                p.get_by_role('textbox',name='昵称').focus()
                p.set_viewport_size({'width':width,'height':340})
                p.wait_for_function("document.querySelector('.welcome-form .btn').getBoundingClientRect().bottom <= innerHeight + 1")
                assert p.evaluate("document.querySelector('.welcome-form .input').getBoundingClientRect().bottom < document.querySelector('.welcome-form .btn').getBoundingClientRect().top")
                assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")
                p.set_viewport_size({'width':width,'height':812})

                p.get_by_role('button',name='开始使用').click()
                expect(p.get_by_role('alert')).to_have_text('请输入昵称')
                p.get_by_role('textbox',name='昵称').fill('同名朋友')
                p.get_by_role('button',name='开始使用').click()
                assert p.evaluate(f"localStorage.getItem('{STORE}')") is None
                p.get_by_role('button',name='自由训练').click()
                expect(p.get_by_role('button',name='设置',exact=True)).to_be_visible()
                d=p.evaluate(f"JSON.parse(localStorage.getItem('{STORE}'))")
                assert len(d['profiles'])==1
                assert d['profiles'][0]['name']=='同名朋友' and d['profiles'][0]['gymMode']=='generic'
                assert d['plans'][0]['source']=='blank'
                names.append(d['profiles'][0]['id'])
                assert not p.get_by_role('button',name='切换训练人，当前：同名朋友').count()
                p.reload()
                expect(p.get_by_role('button',name='设置',exact=True)).to_be_visible()
                assert not p.get_by_role('heading',name='怎么称呼你？').count()
                assert p.evaluate(f"JSON.parse(localStorage.getItem('{STORE}')).profiles[0].id")==names[-1]
                assert not external, external
                c.close()
            assert len(set(names))==3
            # Old installation (including a profile actually named 我) stays exact.
            c, external=context()
            old={'_schemaVersion':1,'profiles':[{'id':'existing-he','name':'何'},{'id':'existing-yu','name':'玉'}],
                 'plans':[],'sets':[],'sports':[],'bodyStats':[],'movements':[],'activities':[],'correctionBackups':[],'_tombstones':{}}
            c.add_init_script(f"localStorage.setItem('{STORE}',{json.dumps(json.dumps(old,ensure_ascii=False))})")
            p=c.new_page();p.goto(base)
            expect(p.get_by_role('button',name='切换训练人，当前：何')).to_be_visible()
            p.get_by_role('button',name='切换训练人，当前：何').click()
            expect(p.get_by_role('button',name='切换训练人，当前：玉')).to_be_visible()
            assert not p.get_by_role('heading',name='怎么称呼你？').count()
            assert p.evaluate(f"JSON.parse(localStorage.getItem('{STORE}')).profiles")==old['profiles']
            c.close()
            # A returning user can recover a local backup before writing any nickname or profile.
            c, external=context()
            p=c.new_page();p.clock.set_fixed_time('2026-12-26T12:00:00+08:00');p.goto(base)
            p.get_by_role('textbox',name='昵称').fill('临时恢复草稿')
            p.get_by_role('button',name='开始使用',exact=True).click()
            p.get_by_role('button',name='恢复已有记录').click()
            p.get_by_role('button',name='返回训练计划选择').click()
            p.get_by_role('button',name='返回修改昵称').click()
            expect(p.get_by_role('textbox',name='昵称')).to_have_value('临时恢复草稿')
            assert p.evaluate(f"localStorage.getItem('{STORE}')") is None
            p.get_by_role('button',name='开始使用',exact=True).click()
            p.get_by_role('button',name='恢复已有记录').click()

            original={**old,'profiles':[{'id':'restore-existing','name':'曾经的我'}],
                      'sets':[{'id':'old-record','profileId':'restore-existing','weight':42,'day':'2026-12-26'}]}
            p.get_by_label('训练备份文件（JSON）').set_input_files({'name':'training.json','mimeType':'application/json','buffer':json.dumps(original).encode()})
            expect(p.get_by_text('共 1 位训练人、1 组记录、0 个自定义动作。')).to_be_visible()
            assert p.evaluate(f"localStorage.getItem('{STORE}')") is None and p.evaluate('diskWrites')==0
            p.get_by_role('button',name='确认恢复备份').click()
            expect(p.get_by_role('button',name='设置',exact=True)).to_be_visible()
            expect(p.get_by_role('heading',name='未识别动作')).to_be_visible()
            expect(p.get_by_role('button',name='未识别动作，记一组')).to_have_count(0)
            p.get_by_role('button',name='未识别动作，查看已记录组').last.click()
            expect(p.locator('.free-moves .record').first).to_be_disabled()
            assert p.evaluate(f"JSON.parse(localStorage.getItem('{STORE}')).profiles")==original['profiles']
            assert p.evaluate(f"JSON.parse(localStorage.getItem('{STORE}')).sets")==original['sets']
            assert p.evaluate("localStorage.getItem('easy-pro-lite-v3-guest-origin-v1')") is None
            assert not external
            c.close()
            # Persistence denial does not silently advance. Retry succeeds when fixed.
            c, external=context()
            c.add_init_script("""window.blockFirst=true;const write=Storage.prototype.setItem;
              Storage.prototype.setItem=function(k,v){if(blockFirst&&k==='easy-pro-store-v1')throw new Error('quota');return write.call(this,k,v)}""")
            p=c.new_page();p.goto(base);p.get_by_role('textbox',name='昵称').fill('离线朋友')
            p.get_by_role('button',name='开始使用').click()
            p.get_by_role('button',name='自由训练').click()
            expect(p.get_by_role('alert')).to_contain_text('未能保存')
            assert p.evaluate(f"localStorage.getItem('{STORE}')") is None
            p.evaluate('blockFirst=false')
            p.get_by_role('button',name='自由训练').click()
            expect(p.get_by_role('button',name='设置',exact=True)).to_be_visible()
            assert not external
            c.close()
            browser.close()
            print('PASS: three mobile widths/themes, zero pre-submit writes, no outgoing network, unique local ID, blank plan, reload bypass, old He/Yu direct switch, failed write and retry')
    finally:
        server.shutdown()
if __name__=='__main__': main()
