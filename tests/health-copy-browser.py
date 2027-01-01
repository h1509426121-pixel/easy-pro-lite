"""Real-browser regression with synthetic files only; all external network denied.

Usage: CHROMIUM_PATH=/path/to/chromium python tests/health-copy-browser.py DIST OUT
"""
import json
import os
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright, expect
from ux_first_launch import seed_legacy, legacy_document

dist = Path(sys.argv[1]).resolve()
out = Path(sys.argv[2]).resolve()
out.mkdir(parents=True, exist_ok=True)
results = []

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

server = ThreadingHTTPServer(('127.0.0.1', 0), partial(Quiet, directory=str(dist)))
Thread(target=server.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{server.server_port}/'

def check(condition, label, detail=''):
    results.append(dict(check=label, passed=bool(condition), detail=detail))

def shot(page, label):
    page.wait_for_timeout(250)
    page.screenshot(path=str(out / f'{label}.png'), animations='disabled')
    size = page.locator('.health-sheet .sheet-body').evaluate(
        '(e)=>({height:e.clientHeight,scroll:e.scrollHeight,width:e.clientWidth,scrollWidth:e.scrollWidth,text:e.innerText.replace(/\\s/g,"").length})'
    )
    results.append(dict(scene=label, **size))
    check(size['scrollWidth'] <= size['width']+1, label+' no horizontal overflow', str(size))

def upload(page, name, obj, index=0):
    content = obj if isinstance(obj, bytes) else json.dumps(obj, ensure_ascii=False).encode()
    page.locator('.health-sheet input[type=file]').nth(index).set_input_files(
        {'name':name,'mimeType':'application/octet-stream' if isinstance(obj,bytes) else 'application/json','buffer':content}
    )

def fixture(long_name=False):
    d=legacy_document('合成训练人'+('VeryLongName'*5 if long_name else ''))
    # A few fake training rows plus one hundred days' worth of summary potential.
    p=d['profiles'][0]['id']
    for i,day in enumerate(['2026-10-01','2026-11-01','2026-12-20','2026-12-28']):
        d['sets'].append({'id':'health-copy-'+str(i),'profileId':p,'day':day,'movementId':'preset:bench-press','mode':'total','weight':45+i*5,'reps':8,'note':'合成私人备注标记'})
    return d

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/tmp/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
    sizes = [(390,844,'light',False),(320,640,'dark',True),(360,800,'light',False),(375,812,'dark',False),(414,896,'light',True),(430,932,'dark',False)] if os.getenv('ALL_SIZES') or os.getenv('ONLY_SIZE') else [(390,844,'light',False)]
    for w,h,theme,large in sizes:
        if os.getenv('ONLY_SIZE') and str(w) != os.getenv('ONLY_SIZE'): continue
        tag=f'{w}-{theme}'+('-large' if large else '')
        ctx=browser.new_context(viewport={'width':w,'height':h},has_touch=True,is_mobile=True,device_scale_factor=1,color_scheme=theme,timezone_id='Asia/Shanghai',locale='zh-CN',service_workers='block',reduced_motion='reduce',accept_downloads=True)
        ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
        page=ctx.new_page()
        page.set_default_timeout(10000)
        errors=[]
        page.on('pageerror',lambda err:errors.append(str(err)))
        page.clock.set_fixed_time('2026-12-29T13:30:00+08:00')
        seed_legacy(page,fixture(long_name=w==320))
        page.add_init_script("""window.testCopied = ''; window.testFailCopy=false;
            Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText: async(text)=>{window.testCopied=text;if(window.testFailCopy)throw Error('blocked')}}})""")
        page.goto(url)
        if large: page.add_style_tag(content='html{font-size:125% !important}')
        page.get_by_role('button',name='数据',exact=True).click()
        page.get_by_role('button',name='健康数据与导入',exact=True).click()
        sheet=page.get_by_role('dialog',name='健康数据与导入')
        expect(sheet).to_be_visible()
        shot(page,tag+'-import-empty')
        # Two native file inputs must be keyboard reachable even inside the modal focus trap.
        pickers=sheet.locator('input[type=file]')
        for i in range(pickers.count()):
            field=pickers.nth(i)
            check(field.evaluate('(e)=>{e.focus();return document.activeElement===e}'),tag+f' file chooser {i} keyboard focus')
        check('暂不可用' not in sheet.inner_text(),tag+' no duplicate generic availability badge')
        check('格式与计算' not in sheet.inner_text(),tag+' internal calculation help removed')
        check('健康参考值' not in sheet.inner_text(),tag+' zero data no reference values')
        upload(page,'sample.xlsx',b'invalid')
        expect(sheet.locator('[role=alert]').first).to_be_visible()
        check('暂不支持 Excel 文件，请另存为 CSV 后导入' in sheet.inner_text(),tag+' concise Excel error')
        shot(page,tag+'-import-error')
        records=[
            {'kind':'steps','day':'2026-12-20','normalizedValue':5000,'normalizedUnit':'steps','sourceRecordId':'s1'},
            {'kind':'steps','day':'2026-12-28','normalizedValue':6200,'normalizedUnit':'steps','sourceRecordId':'s2'},
            {'kind':'weight','day':'2026-12-26','normalizedValue':72.5,'normalizedUnit':'kg','sourceRecordId':'weight-fixture-scale-serial-1','sourceDeviceId':'fixture-scale-serial-1'},
        ]
        upload(page,'样例-有超长文件名称用于验证小屏多行自然换行不会遮盖移除按钮.json',records)
        expect(sheet.get_by_text('健康参考值',exact=True)).to_be_visible()
        shot(page,tag+'-import-success')
        copy=sheet.inner_text()
        check('已导入 3 条记录' in copy,tag+' import uses single compact success')
        check('跳过 0' not in copy and '跳过0' not in copy,tag+' zero skips omitted')
        check('HRV' not in copy and '睡眠' not in copy and '静息心率' not in copy,tag+' no unrelated metrics')
        check('mi-parser' not in copy,tag+' no parser version')
        check('6,200 步' in copy and '72.5 kg' in copy,tag+' correct recent health values')
        bad=records+[
            {'kind':'unsupported','day':'2026-12-28','normalizedValue':None},
            {'kind':'weight','day':'2026-12-28','normalizedValue':999,'normalizedUnit':'kg','sourceRecordId':'bad','qualityFlags':['anomaly_range']},
        ]
        upload(page,'带空缺.json',bad)
        expect(sheet.locator('[role=status]').filter(has_text='跳过')).to_be_visible()
        shot(page,tag+'-import-skip')
        copy=sheet.inner_text()
        check('跳过 1 行' in copy and '缺失' in copy,tag+' nonzero skips and reason retained')
        check('1 条数值缺失或异常' in copy and '999 kg' not in copy,tag+' flagged anomaly omitted from averages and counted')
        upload(page,'HRV.json',[
            {'kind':'hrv','day':'2026-12-28','normalizedValue':v,'normalizedUnit':'ms','metricType':method,'sourceRecordId':method}
            for method,v in [('RMSSD',49),('SDNN',77)]
        ])
        reference=sheet.locator('details.health-reference')
        for method,val in [('RMSSD',49),('SDNN',77)]:
            row=reference.filter(has_text=method)
            expect(row.locator('summary')).to_contain_text(f'{val} ms',timeout=30000)
            row.locator('summary').click()
            check('1 天有记录' in row.inner_text(),tag+f' one-day {method} coverage honest')
        shot(page,tag+'-limited-hrv')
        for row in reference.all():
            if row.get_attribute('open') is not None: row.locator('summary').click()
        with page.expect_download() as download_event:
            sheet.get_by_role('button',name='导出健康备份',exact=True).click()
        backup=download_event.value.path().read_bytes()
        upload(page,'损坏的备份.json',b'{}',1)
        expect(sheet.get_by_role('alert').filter(has_text='备份')).to_be_visible()
        check(not sheet.get_by_role('button',name='确认恢复').count(),tag+' invalid backup cannot confirm')
        shot(page,tag+'-backup-error')
        upload(page,'健康备份-'+('VeryLongFileName'*7)+'.json',backup,1)
        expect(sheet.get_by_role('button',name='确认恢复',exact=True)).to_be_visible()
        sheet.get_by_role('button',name='确认恢复',exact=True).scroll_into_view_if_needed()
        shot(page,tag+'-health-restore-preview')
        owner=sheet.locator('.health-row > strong')
        check(owner.evaluate('e=>{const r=document.createRange();r.selectNodeContents(e); const box=e.getBoundingClientRect();return [...r.getClientRects()].every(b=>b.right<=box.right+1 && b.left>=box.left-1)}'),tag+' complete restore owner fits')

        if w==320:
            owner.scroll_into_view_if_needed()
            shot(page,tag+'-restore-long-owner')
        check('覆盖' in sheet.inner_text() and '合成训练人' in sheet.inner_text(),tag+' restore owner and overwrite warning')
        sheet.get_by_role('button',name='取消',exact=True).click()
        check(not sheet.get_by_role('button',name='确认恢复').count(),tag+' cancel clears restore preview')
        if w in (320,390):
            other=json.loads(backup); other['profileId']='other-synthetic-profile'
            upload(page,'其他合成档案.json',other,1)
            expect(sheet.get_by_role('alert').filter(has_text='另一位训练人')).to_be_visible()
            check(not sheet.get_by_role('button',name='确认恢复').count(),tag+' other owner backup refused')
            upload(page,'本机合成档案.json',backup,1)
            sheet.get_by_role('button',name='确认恢复',exact=True).click()
            expect(sheet.get_by_role('button',name='确认恢复',exact=True)).to_have_count(0)
            with page.expect_download() as dl:
                sheet.get_by_role('button',name='导出健康备份',exact=True).click()
            check(json.loads(dl.value.path().read_bytes())['data']['records']==json.loads(backup)['data']['records'],tag+' same-profile restore retains exact original records')
        sheet.get_by_role('button',name='关闭',exact=True).click()
        page.get_by_role('button',name='AI 分析导出',exact=True).click()
        sheet=page.get_by_role('dialog',name='AI 分析导出')
        expect(sheet).to_be_visible()
        shot(page,tag+'-ai-default')
        check(sheet.get_by_role('checkbox',name='匿名导出').is_checked(),tag+' anonymize default')
        check(sheet.locator('.health-actions .btn').first.evaluate(
            '(e)=>{const r=document.createRange();r.selectNodeContents(e);return r.getClientRects().length===1}'
        ),tag+' copy action label avoids orphan wrap')
        sheet.get_by_role('button',name='复制分析摘要',exact=True).click()
        expect(page.get_by_text('已复制分析摘要',exact=True).first).to_be_visible()
        shot(page,tag+'-ai-copy-success')
        check(not sheet.locator('.health-export-preview').is_visible(),tag+' success hides long text')
        original=page.evaluate('window.testCopied')
        check(len(original)>100,tag+' actual copy full text',str(len(original)))
        if sheet.get_by_role('button',name='查看内容',exact=True).count():
            sheet.get_by_role('button',name='查看内容',exact=True).click()
            expect(sheet.locator('textarea.health-export-preview')).to_be_visible()
            check(sheet.locator('textarea.health-export-preview').input_value()==original,tag+' preview exact full clipboard')
        page.evaluate('window.testFailCopy=true')
        sheet.get_by_role('button',name='复制分析摘要',exact=True).click()
        shot(page,tag+'-ai-copy-fail')
        preview=sheet.locator('textarea.health-export-preview')
        check(preview.is_visible(),tag+' fallback editable-area visible readonly')
        if preview.count():
            check(preview.input_value()==page.evaluate('window.testCopied'),tag+' failed copy preserves full text')
            check(preview.evaluate('(e)=>e.clientHeight<130 && e.scrollHeight>e.clientHeight'),tag+' default preview limited to 4 rows')
            sheet.get_by_role('button',name='全选',exact=True).click()
            check(preview.evaluate('(e)=>e.selectionStart===0 && e.selectionEnd===e.value.length'),tag+' select all exact')
            sheet.get_by_role('button',name='展开全文',exact=True).click()
            expect(sheet.get_by_role('button',name='收起全文',exact=True)).to_be_visible()
            check(preview.input_value()==page.evaluate('window.testCopied'),tag+' expanded content exact')
            sheet.get_by_role('button',name='7天',exact=True).click()
            check(not preview.is_visible(),tag+' option change hides stale preview')
        anon=sheet.get_by_role('checkbox',name='匿名导出')
        notes=sheet.get_by_role('checkbox',name='包含私人备注')
        def export_file():
            with page.expect_download() as dl:
                sheet.get_by_role('button',name='导出分析文件',exact=True).click()
            return dl.value.path().read_text()
        anon.uncheck()
        check(not notes.is_checked(),tag+' named export notes initially off')
        shot(page,tag+'-ai-privacy-named')
        named=export_file()
        check('合成私人备注标记' not in named,tag+' unchecked notes absent from actual download')
        check('fixture-scale-serial-1' in json.loads(named)['bodyTrends']['perDeviceSeries'],tag+' named export retains original scale ID and grouping')
        notes.check()
        check('合成私人备注标记' in export_file(),tag+' explicit opt-in includes notes')
        anon.check()
        check(not notes.is_visible(),tag+' anonymous hides private notes toggle')
        anonymous=export_file()
        check('合成私人备注标记' not in anonymous,tag+' anonymous after opt-in still strips notes')
        check('fixture-scale-serial-1' not in anonymous,tag+' anonymous download removes scale ID and composite occurrences')
        measure=json.loads(anonymous)['bodyMeasurements'][0]
        check(measure['weight']==72.5 and measure['measureDevice'].startswith('device-'),tag+' scale alias retains real measurement')
        anon.uncheck()
        check(not notes.is_checked(),tag+' returning to named export requires fresh opt-in')
        check(not errors,tag+' no JS errors',str(errors))
        ctx.close()
    browser.close()
server.shutdown()
(out/'results.json').write_text(json.dumps(results,ensure_ascii=False,indent=2))
failures=[r for r in results if r.get('passed') is False]
print('checks:',sum('passed' in r for r in results),'failures:',len(failures))
for f in failures: print(f)
if failures: sys.exit(1)
