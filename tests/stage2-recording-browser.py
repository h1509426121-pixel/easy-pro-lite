"""Isolated browser regression: anonymous plates session uses actual last group."""
from record_continue import continue_group
from pathlib import Path
from os import environ
import runpy
from playwright.sync_api import sync_playwright,expect

base=runpy.run_path(str(Path(__file__).with_name('ux-friend-trial-stage1.py')))
fixture=base['f']; btn=base['btn']; wait_count=base['wait_count']; rows=base['sets']; url=base['URL']
try:
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox','--disable-dev-shm-usage'])
        context,p=base['ctx_page'](browser)
        try:
            p.clock.set_fixed_time("2026-12-28T09:00:00+08:00")
            p.goto(url)
            btn(p,'添加动作').click()
            p.get_by_role('searchbox',name='搜索动作，或输入新动作名称',exact=True).fill('哈克深蹲')
            p.locator('.movement-picker-body').get_by_role('button',name='哈克深蹲',exact=False).first.click()
            sheet=p.locator('.record-set-sheet')
            expect(sheet).to_be_visible()
            sheet.locator('.more-options summary').click()
            btn(p,'计重方式').click()
            p.locator('.list-row').filter(has_text='单侧挂片').first.click()
            expect(sheet.locator('.metric-unit').filter(has_text='每侧')).to_be_visible()
            sheet.get_by_role('spinbutton',name='次数',exact=True).fill('10')
            expect(sheet.locator('.set-save')).to_have_text('先存次数，重量后补')
            sheet.get_by_role('spinbutton',name='重量',exact=True).fill('20')
            sheet.locator('.set-save').click()
            wait_count(p,1)
            first=list(rows(p).values())[-1]
            assert first['mode']=='plates' and first['weight']==20 and first['reps']==10 and not first.get('loadContext')
            btn(p,'哈克深蹲，记一组').click()
            expect(sheet.get_by_role('spinbutton',name='重量',exact=True)).to_have_value('20')
            expect(sheet.get_by_role('spinbutton',name='次数',exact=True)).to_have_value('10')
            expect(sheet.locator('.metric-unit').filter(has_text='每侧')).to_be_visible()
            sheet.get_by_role('spinbutton',name='重量',exact=True).fill('25')
            sheet.get_by_role('spinbutton',name='次数',exact=True).fill('9')
            sheet.locator('.set-save').click()
            wait_count(p,2)
            continue_group(p,'哈克深蹲')
            wait_count(p,3)
            last=list(rows(p).values())[-1]
            assert last['mode']=='plates' and last['weight']==25 and last['reps']==9 and not last.get('loadContext')
            expect(btn(p,'结束训练')).to_have_count(0)
            from datetime import datetime,timedelta
            # Use a known same-day timestamp before opening the original session below.
            p.clock.set_fixed_time(datetime.fromisoformat(last['createdAt']).astimezone()+timedelta(hours=5));p.reload()
            expect(btn(p,'哈克深蹲，再记一组与刚才相同')).to_have_count(0)
            expect(btn(p,'暂时跳过')).to_have_count(0)
            expect(p.get_by_text('注册后换手机也不丢',exact=True)).to_have_count(0)
            btn(p,'哈克深蹲，记一组').click()
            expect(sheet.get_by_role('spinbutton',name='重量',exact=True)).to_have_value('')
            assert not fixture['calls'] and not fixture['unknown'],(fixture['calls'],fixture['unknown'])
            print('PASS actual plates 20×10 plus continuation; 25×9 plus continuation; ended workout clears anonymous continuation; plain pending label; isolated network',flush=True)
        finally:
            context.close();browser.close()
finally:
    fixture['server'].shutdown();fixture['server'].server_close()
