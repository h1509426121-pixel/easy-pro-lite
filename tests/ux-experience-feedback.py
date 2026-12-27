"""Actual app feedback/consent flow. All network is intercepted; never hits production."""
import json
import os
from datetime import datetime, timedelta, timezone
import uuid
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright, expect
from ux_first_launch import complete_first_launch, legacy_document, seed_legacy


def main():
    static = Path(__file__).resolve().parents[1] / 'dist'
    server = ThreadingHTTPServer(('127.0.0.1', 0), partial(SimpleHTTPRequestHandler, directory=str(static)))
    Thread(target=server.serve_forever, daemon=True).start()
    base = f'http://127.0.0.1:{server.server_port}/'
    headers = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS',
               'Access-Control-Allow-Headers': 'apikey, content-type, prefer'}
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH') or None, args=['--no-sandbox'])
            for width in (320, 375, 430):
                for theme in ('light', 'dark'):
                    calls = []
                    usage_calls = []
                    context = browser.new_context(viewport={'width': width, 'height': 760},
                                                  color_scheme=theme, is_mobile=True, has_touch=True)

                    def route(r):
                        if r.request.url.startswith(base):
                            return r.continue_()
                        if '/rest/v1/easy_lite_feedback' in r.request.url:
                            if r.request.method == 'OPTIONS':
                                return r.fulfill(status=204, headers=headers)
                            assert r.request.method == 'POST'
                            calls.append(r.request.post_data_json)
                            return r.fulfill(status=503 if len(calls) == 1 else 201, headers=headers)
                        # Any actual contact to a backend, including statistics, is blocked and visible.
                        if '/rest/v1/easy_lite_usage_reports' in r.request.url:
                            usage_calls.append(r.request.url)
                        return r.abort()

                    context.route('**/*', route)
                    page = context.new_page()
                    doc = None
                    if width == 375 and theme == 'dark':
                        doc = legacy_document('何')
                        doc['profiles'].append({'id': 'other-synthetic', 'name': '玉'})
                        seed_legacy(page, doc)
                    page.goto(base)
                    if doc is None:
                        # The first screen is clean. No disclosure marker or
                        # analytics starts until the settings notice actually paints.
                        notice = page.get_by_text('默认每周向维护者发送本设备', exact=False)
                        expect(notice).to_have_count(0)
                        assert page.evaluate("localStorage.getItem('easypro.experience.noticed.v1')") is None
                        page.get_by_role('button', name='开始使用', exact=True).click()
                        expect(page.get_by_role('alert')).to_have_text('请输入昵称')
                        assert page.evaluate("localStorage.getItem('easypro.experience.noticed.v1')") is None
                        page.get_by_role('textbox',name='昵称').fill('合成新朋友')
                        page.get_by_role('button', name='开始使用', exact=True).click()
                        expect(notice).to_have_count(0)
                        assert page.evaluate("localStorage.getItem('easypro.experience.noticed.v1')") is None
                        assert page.evaluate("localStorage.getItem('easy-pro-store-v1')") is None
                        page.get_by_role('button',name='自由训练',exact=True).click()
                        expect(page.get_by_role('button',name='设置',exact=True)).to_be_visible()
                        assert page.evaluate("localStorage.getItem('easypro.experience.noticed.v1')") is None
                        assert page.evaluate("localStorage.getItem('easypro.experience.consent.v1')") is None
                        assert not usage_calls
                        page.get_by_role('button', name='设置', exact=True).click()
                        page.get_by_role('button', name='关于 Easy Pro', exact=False).click()
                        notice = page.get_by_text('默认每周向维护者发送本设备', exact=False)
                        expect(notice).to_have_count(0)
                        assert page.evaluate("localStorage.getItem('easypro.experience.noticed.v1')") is None, 'About must not initialize metrics'
                        info=page.locator('.settings-data-info')
                        expect(info).to_be_visible();assert not info.evaluate('e=>e.open')
                        info.locator('summary').click()
                        expect(info.get_by_text('不含训练、昵称或身体数据',exact=False)).to_be_visible()
                        expect(info.get_by_text('人数少时可能被识别',exact=False)).to_be_visible()
                        assert page.evaluate("localStorage.getItem('easypro.experience.consent.v1')") is None
                        info.locator('summary').click()

                        page.get_by_role('button', name='返回', exact=True).click()
                        page.get_by_role('button', name='关闭', exact=True).click()

                    else:
                        page.get_by_role('button', name='切换训练人，当前：何').click()
                        expect(page.get_by_role('button', name='切换训练人，当前：玉')).to_be_visible()
                        assert page.evaluate("localStorage.getItem('easypro.experience.noticed.v1')") is None
                        page.get_by_role('button', name='设置', exact=True).click()
                        page.get_by_role('button', name='关于 Easy Pro', exact=False).click()
                        notice = page.get_by_text('默认每周向维护者发送本设备', exact=False)
                        expect(notice).to_have_count(0)
                        assert page.evaluate("localStorage.getItem('easypro.experience.noticed.v1')") is None, 'About must not initialize metrics'
                        info=page.locator('.settings-data-info')
                        expect(info).to_be_visible();assert not info.evaluate('e=>e.open')
                        info.locator('summary').click()
                        expect(info.get_by_text('不含训练、昵称或身体数据',exact=False)).to_be_visible()
                        expect(info.get_by_text('人数少时可能被识别',exact=False)).to_be_visible()
                        assert page.evaluate("localStorage.getItem('easypro.experience.consent.v1')") is None
                        info.locator('summary').click()

                        page.get_by_role('button', name='返回', exact=True).click()
                        page.get_by_role('button', name='关闭', exact=True).click()
                    original = page.evaluate("localStorage.getItem('easy-pro-store-v1')")
                    expect(page.get_by_role('button', name='反馈建议', exact=True)).to_have_count(0)
                    page.get_by_role('button', name='设置', exact=True).click()
                    page.get_by_role('button', name='反馈建议', exact=True).click()
                    expect(page.get_by_role('heading', name='反馈建议')).to_be_visible()
                    notice = page.locator('#experience-sharing-notice')
                    expect(notice).to_have_text('每周发送使用及报错统计')
                    expect(notice).to_have_attribute('data-usage-notice-visible','true')
                    assert page.evaluate("localStorage.getItem('easypro.experience.noticed.v1')"), 'visible compact sending notice did not initialize'
                    toggle=page.get_by_role('switch', name='每周发送使用及报错统计', exact=True)
                    expect(toggle).to_have_attribute('aria-checked','true')
                    expect(page.locator('.experience-details')).to_have_count(0)
                    submit = page.get_by_role('button', name='发送反馈', exact=True)
                    expect(submit).to_be_disabled()
                    textbox = page.get_by_role('textbox', name='有什么想改的？')
                    textbox.fill('合成测试：保存按钮太小')
                    assert len(calls) == 0
                    submit.click()
                    expect(page.get_by_text('暂未确认提交成功', exact=False)).to_be_visible(timeout=15000)
                    expect(textbox).to_have_value('合成测试：保存按钮太小')
                    submit.click()
                    expect(page.get_by_text('反馈已提交，谢谢！')).to_be_visible(timeout=15000)
                    expect(textbox).to_have_value('')
                    assert len(calls) == 2 and calls[0] == calls[1], calls
                    assert set(calls[0]) == {'report_id', 'app_version', 'category', 'message'}, calls
                    assert calls[0]['category'] == 'other' and calls[0]['message'] == '合成测试：保存按钮太小'
                    expect(page.get_by_role('switch', name='每周发送使用及报错统计', exact=True)).to_have_attribute('aria-checked', 'true')
                    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                    page.reload()
                    page.get_by_role('button', name='设置', exact=True).click()
                    page.get_by_role('button', name='反馈建议', exact=True).click()
                    toggle=page.get_by_role('switch', name='每周发送使用及报错统计', exact=True)
                    expect(toggle).to_have_attribute('aria-checked', 'true')
                    toggle.click()
                    expect(toggle).to_have_attribute('aria-checked', 'false')
                    page.get_by_role('button', name='返回', exact=True).click()
                    expect(page.get_by_role('heading', name='设置')).to_be_visible()
                    page.get_by_role('button', name='关于 Easy Pro', exact=False).click()
                    notice = page.get_by_text('默认每周向维护者发送本设备', exact=False)
                    expect(notice).to_have_count(0)
                    assert page.evaluate("localStorage.getItem('easypro.experience.consent.v1')") == 'off'
                    page.get_by_role('button', name='返回', exact=True).click()
                    page.get_by_role('button', name='反馈建议', exact=True).click()
                    expect(page.get_by_role('switch', name='每周发送使用及报错统计', exact=True)).to_have_attribute('aria-checked', 'false')
                    page.get_by_role('button', name='返回', exact=True).click()
                    page.get_by_role('button', name='关闭', exact=True).click()
                    assert page.evaluate("localStorage.getItem('easy-pro-store-v1')") == original
                    assert not usage_calls, usage_calls
                    context.close()
                    print(f'PASS feedback retry + visible compact notice/default-on/stop + unchanged records {width} {theme}', flush=True)
            # Completed-week upload is the only automatic network path. Seed
            # synthetic week counters, not training data; the generation is local.
            context=browser.new_context(viewport={'width':375,'height':760},is_mobile=True,has_touch=True)
            uploads=[]
            def route_weekly(r):
                if r.request.url.startswith(base): return r.continue_()
                if '/rest/v1/easy_lite_usage_reports' in r.request.url:
                    if r.request.method=='OPTIONS': return r.fulfill(status=204,headers=headers)
                    uploads.append(r.request.post_data_json)
                    return r.fulfill(status=201,headers=headers)
                return r.abort()
            context.route('**/*',route_weekly)
            page=context.new_page(); page.goto(base); complete_first_launch(page,'合成周统计')
            now=datetime.now(timezone.utc).date()
            week=(now-timedelta(days=now.weekday()+7)).isoformat()
            generation=str(uuid.uuid4()); report_id=str(uuid.uuid4())
            report={'week_start':week,'app_version':'1.0.53','report_id':report_id,'metrics':{'set_save_ok':3,'set_timed_ok':2,'set_seconds':17},'sealed':False}
            state={'v':1,'generation':generation,'weeks':[report]}
            page.evaluate("""state=>{localStorage.removeItem('easypro.experience.consent.v1');localStorage.removeItem('easypro.experience.noticed.v1');localStorage.setItem('easypro.experience.v1',JSON.stringify(state))}""",state)
            page.reload();page.wait_for_timeout(1900)
            assert not uploads, 'old queued reports escaped without consent'
            page.evaluate("""args=>{localStorage.setItem('easypro.experience.consent.v1',args.generation);localStorage.setItem('easypro.experience.v1',JSON.stringify(args.state))}""",{'generation':generation,'state':state})
            page.reload();page.wait_for_timeout(2500)
            assert len(uploads)==1,uploads
            assert uploads[0]=={k:v for k,v in report.items() if k!='sealed'},uploads
            page.reload();page.wait_for_timeout(1900)
            assert len(uploads)==1,'acknowledged weekly report replayed'
            context.close();print('PASS completed-week report consent fence, exact payload and ACK',flush=True)
            browser.close()
    finally:
        server.shutdown()


if __name__ == '__main__':
    main()
