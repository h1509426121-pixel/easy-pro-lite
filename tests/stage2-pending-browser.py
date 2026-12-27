"""Stage 2 actual incomplete-set lifecycle, no real cloud requests."""
import runpy
from pathlib import Path
from os import environ
from playwright.sync_api import sync_playwright,expect
base=runpy.run_path(str(Path(__file__).with_name('ux-friend-trial-stage1.py')))
f=base['f'];btn=base['btn'];rows=base['sets'];wait_count=base['wait_count']
try:
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox','--disable-dev-shm-usage'])
        c,p=base['ctx_page'](browser,320,'dark')
        try:
            p.goto(base['URL'])
            btn(p,'平板杠铃卧推').tap()
            sheet=p.locator('.record-set-sheet')
            sheet.get_by_role('spinbutton',name='次数',exact=True).fill('10')
            expect(sheet.locator('.set-save')).to_have_text('先存次数，重量后补')
            sheet.locator('.set-save').tap();wait_count(p,1)
            first=next(iter(rows(p).values()))
            assert first['weight'] is None and first['reps']==10
            expect(btn(p,'补齐 1 组')).to_be_visible()
            expect(btn(p,'平板杠铃卧推，再记一组与刚才相同')).to_have_count(0)
            p.reload();expect(btn(p,'补齐 1 组')).to_be_visible()
            btn(p,'补齐 1 组').tap()
            expect(sheet.get_by_role('spinbutton',name='次数',exact=True)).to_have_value('10')
            sheet.get_by_role('spinbutton',name='重量',exact=True).fill('20')
            sheet.locator('.set-save').tap()
            expect(btn(p,'补齐 1 组')).to_have_count(0)
            wait_count(p,1);actual=next(iter(rows(p).values()))
            assert actual['id']==first['id'] and actual['weight']==20 and actual['reps']==10
            assert not f['calls'] and not f['unknown'] and not f['page_errors']
            print('PASS incomplete set persisted across reload, cannot quick-repeat, one-tap 补齐 retains original ID and updates actual weight',flush=True)
        finally:c.close();browser.close()
finally:f['server'].shutdown();f['server'].server_close()
