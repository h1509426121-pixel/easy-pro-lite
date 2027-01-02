"""Compare actual isolated mobile screens for the new features and established UI.
Synthetic fixtures only; no production requests, uploads or data.
"""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from importlib.machinery import SourceFileLoader
from pathlib import Path
from threading import Thread
import os, sys, json
from playwright.sync_api import sync_playwright, expect
from ux_first_launch import seed_legacy
fixture=SourceFileLoader('recovery_fixture',str(Path(__file__).with_name('ux-muscle-readiness.py'))).load_module()
dist,out=map(lambda x:Path(x).resolve(),sys.argv[1:3]);out.mkdir(parents=True,exist_ok=True)
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*a):pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(dist)));Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
baseline=os.getenv('BASELINE')=='1'
results=[];failures=[]
def check(condition,label,detail=None):
    results.append({'check':label,'passed':bool(condition),'detail':detail})
    if not condition:failures.append(label)
def scene(b,w,h,theme,large):
    c=b.new_context(viewport={'width':w,'height':h},is_mobile=True,has_touch=True,device_scale_factor=1,
        locale='zh-CN',timezone_id='Asia/Shanghai',color_scheme=theme,service_workers='block',reduced_motion='reduce')
    c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
    p=c.new_page();p.set_default_timeout(8000);errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
    p.clock.set_fixed_time(fixture.NOW);seed_legacy(p,fixture.training_document());p.goto(url)
    if large:p.add_style_tag(content='html{font-size:125%!important}')
    tag=f'{w}-{theme}'+('-large' if large else '')
    def btn(name,root=p):return root.get_by_role('button',name=name,exact=True)
    def snap(name,root=None):
        p.wait_for_timeout(130);p.screenshot(path=str(out/f'{tag}-{name}.png'))
        target=root or p.locator('.panel:not([inert])').first
        if target.count():
            dimensions=target.evaluate("""e=>({w:e.clientWidth,sw:e.scrollWidth,inner:[...e.querySelectorAll('.nutrition-section,.nutrition-row,.nutrition-status,.nutrition-day-type,.nutrition-scoops,.health-section,.health-actions,.mr-panel,.mr-atlas,.mr-row,.mr-key,.mr-detail')].filter(x=>x.clientWidth>0).map(x=>({cls:x.className,sw:x.scrollWidth,w:x.clientWidth}))})""")
            check(dimensions['sw']<=dimensions['w']+1,tag+' '+name+' no sheet overflow',dimensions)
            for e in dimensions['inner']:check(e['sw']<=e['w']+1,tag+' '+name+' '+e['cls']+' no overflow',e)
    def open_sheet(name):
        btn(name).tap();s=p.get_by_role('dialog',name=name);expect(s).to_be_visible();return s
    def close_sheet(s):
        btn('关闭',s).tap();expect(s).to_have_count(0)
    snap('01-training')
    p.locator('.add-set').first.tap()
    record=p.locator('.record-set-sheet');expect(record).to_be_visible()
    record.locator('.more-options summary').tap()
    native_check=record.get_by_role('checkbox',name='每侧分别计数')
    expect(native_check).to_be_visible()
    checkmark=record.locator('.secondary-check-row .secondary-checkmark')
    expect(checkmark).to_be_visible()
    checkmark.scroll_into_view_if_needed();snap('01b-training-options',record)
    close_sheet(record)
    p.get_by_role('tab',name='周计划',exact=True).tap();snap('02-week')
    btn('地图').tap();snap('03-map')
    btn('数据').tap();snap('04-data')
    btn('记录').tap();s=p.get_by_role('dialog');expect(s).to_be_visible();snap('05-body-record',s);close_sheet(s)
    s=open_sheet('训练历史');snap('06-history',s);close_sheet(s)
    s=open_sheet('今日营养');expect(s.get_by_role('combobox',name='早餐')).to_be_visible()
    snap('07-nutrition-default',s)
    btn('训练日',s).tap();expect(btn('训练日',s)).to_have_attribute('aria-pressed','true')
    lunch=s.get_by_role('combobox',name='午餐')
    lunch.select_option('high_carb_low_protein')
    expect(lunch).to_have_value('high_carb_low_protein')
    fit=lunch.evaluate("""e=>{let c=getComputedStyle(e),ctx=document.createElement('canvas').getContext('2d');ctx.font=c.fontWeight+' '+c.fontSize+' '+c.fontFamily;return {text:ctx.measureText(e.selectedOptions[0].text).width,space:e.clientWidth-parseFloat(c.paddingLeft)-parseFloat(c.paddingRight)}}""")
    check(fit['text']<=fit['space']+1,tag+' longest native meal option fits',fit)
    for name,value in [('早餐','standard'),('午餐','heavy_oil_sodium'),('晚餐','chicken')]:s.get_by_role('combobox',name=name).select_option(value)
    btn('加餐',s).tap();expect(btn('加餐',s)).to_have_attribute('aria-pressed','true')
    s.locator('.nutrition-body').evaluate('e=>e.scrollTop=0')
    snap('08-nutrition-meals',s)
    s.get_by_text('营养估算（选填）',exact=True).tap()
    s.get_by_role('spinbutton',name='食物蛋白（不含乳清，g）').fill('100')
    s.get_by_role('spinbutton',name='每勺乳清蛋白（g）').fill('25')
    s.get_by_role('spinbutton',name='已摄入钙（mg）').fill('850')
    s.get_by_role('spinbutton',name='已摄入钠（mg）').fill('2200')
    btn('保存估算',s).tap();expect(s.get_by_text('估计可补1勺')).to_be_visible()
    s.get_by_text('营养估算（选填）',exact=True).scroll_into_view_if_needed();snap('09-nutrition-estimate',s)
    s.get_by_text('营养估算（选填）',exact=True).tap()
    btn('1勺',s).tap();expect(btn('1勺',s)).to_have_attribute('aria-pressed','true')
    btn('+500',s).tap();expect(s.locator('.nutrition-water strong')).to_have_text('500')
    s.locator('.nutrition-water').scroll_into_view_if_needed();snap('10-nutrition-supp-water',s)
    s.get_by_text('食品安全',exact=True).tap();s.get_by_text('食品安全',exact=True).scroll_into_view_if_needed();snap('11-nutrition-safety',s)
    s.get_by_text('备注与备份',exact=True).tap();s.locator('.nutrition-backup-actions').scroll_into_view_if_needed();snap('12-nutrition-backup',s)
    # Measurements on actual controls, not a standalone mock.
    metrics=s.evaluate("""e=>{
      const style=x=>{const c=getComputedStyle(x);return {left:x.getBoundingClientRect().left,fs:c.fontSize,bg:c.backgroundColor,pad:c.paddingLeft,radius:c.borderTopLeftRadius,minHeight:c.minHeight,border:c.borderLeftWidth,gap:c.gap,width:x.getBoundingClientRect().width}}
      let section=e.querySelector('.nutrition-section'),head=section.querySelector('h3'),row=section.querySelector('.nutrition-row'),selected=e.querySelector('.nutrition-seg[aria-pressed="true"]'),sel=e.querySelector('select'),check=e.querySelector('.nutrition-check'),disclose=e.querySelector('.nutrition-more summary');
      return {section:style(section),head:style(head),row:style(row),selected:style(selected),select:style(sel),check:style(check),disclosure:style(disclose),directIcon:!!disclose.querySelector('.icon'),allSelects:[...e.querySelectorAll('.nutrition-meal-row select')].map(style),body:style(e.querySelector('.sheet-body'))}
    }""")
    results.append({'scene':tag+' nutrition-design','metrics':metrics})
    check(metrics['head']['left']==metrics['row']['left'],tag+' nutrition heading row alignment',metrics)
    check(metrics['section']['pad']=='0px',tag+' nutrition no nested card inset',metrics)
    check(metrics['directIcon'],tag+' nutrition disclosure uses shared chevron',metrics)
    check(metrics['section']['gap']=='0px',tag+' nutrition avoids duplicate row gaps',metrics)
    check(max(x['width'] for x in metrics['allSelects'])-min(x['width'] for x in metrics['allSelects'])<=1,tag+' equal meal field widths',metrics)
    check(metrics['section']['border']=='0px',tag+' no nested card border',metrics)
    close_sheet(s)
    s=open_sheet('肌群与恢复');expect(s.locator('.mr-panel')).to_be_visible();snap('13-recovery',s)
    fixture.tap_muscle(p,s.locator('.mr-figures'),'胸大肌');expect(s.locator('.mr-detail')).to_be_visible();snap('14-recovery-detail',s)
    check(s.locator('.mr-detail').evaluate("e=>getComputedStyle(e).paddingLeft==='0px'"),tag+' recovery details align with sheet')
    check(s.locator('.mr-intro h3').evaluate("e=>getComputedStyle(e).fontSize===getComputedStyle(e.closest('.sheet').querySelector('.sheet-head h2')).fontSize"),tag+' recovery heading shared title scale')
    s.get_by_role('button',name='收起肌群详情').tap()
    s.get_by_role('button',name='今天不舒服',exact=True).tap();s.locator('.mr-feedback-grid').scroll_into_view_if_needed();snap('15-recovery-feedback',s)
    close_sheet(s)
    s=open_sheet('健康数据与导入');snap('16-health',s)
    close_sheet(s)
    s=open_sheet('AI 分析导出');snap('17-ai-export',s);expect(s.get_by_role('checkbox',name='匿名导出')).to_be_checked()
    range_metrics=s.locator('.health-range-row').evaluate("""e=>{let c=getComputedStyle(e),b=[...e.querySelectorAll('button')];return {display:c.display,cols:c.gridTemplateColumns.split(' ').length,rows:[...new Set(b.map(x=>x.offsetTop))].length,allFit:b.every(x=>x.scrollWidth<=x.clientWidth+1)}}""")
    check(range_metrics['display']=='grid' and range_metrics['cols']==(4 if w<375 else 7) and range_metrics['rows']==(2 if w<375 else 1) and range_metrics['allFit'],tag+' AI periods use non-overlapping shared grid',range_metrics)
    s.get_by_role('checkbox',name='匿名导出').uncheck();expect(s.get_by_role('checkbox',name='包含私人备注')).not_to_be_checked()
    s.get_by_role('checkbox',name='匿名导出').check();expect(s.get_by_role('checkbox',name='匿名导出')).to_be_checked()
    s.get_by_text('高级导出',exact=True).tap();snap('18-ai-advanced',s);close_sheet(s)
    btn('设置').tap();d=p.get_by_role('dialog',name='设置');expect(d).to_be_visible();snap('19-settings',d)
    d.get_by_role('button',name='账号与备份',exact=False).tap();snap('20-account-backup',d)
    btn('关闭',d).tap();expect(d).to_have_count(0)
    check(not errors,tag+' no page errors',errors)
    c.close();print(tag,'captured',flush=True)
try:
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
        cases=[(390,844,'light',False),(320,640,'dark',True),(360,800,'light',False),(375,812,'dark',True),(414,896,'light',True),(430,932,'dark',False)]
        for case in cases[:1] if os.getenv('ONE_CASE')=='1' else cases:scene(b,*case)
        b.close()
finally:
    server.shutdown();server.server_close();(out/'results.json').write_text(json.dumps(results,ensure_ascii=False,indent=2))
print('checks',sum('passed' in r for r in results),'failures',len(failures))
for f in failures:print('ISSUE',f)
if failures and not baseline:sys.exit(1)
