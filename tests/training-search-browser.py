"""Actual no-map release search, ranking and no accidental duplicate creation.
Only serves the local compiled distribution and blocks every external request."""
import os, re, threading, json
from pathlib import Path
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright, expect
from ux_first_launch import complete_first_launch
ROOT=Path(__file__).resolve().parents[1]
DIST=Path(os.environ.get('QA_DIST', ROOT/'dist')).resolve()
OUT=Path(os.environ.get('QA_SEARCH_OUT','/tmp/easy-training-search'));OUT.mkdir(parents=True,exist_ok=True)
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(DIST)))
threading.Thread(target=server.serve_forever,daemon=True).start();url=f'http://127.0.0.1:{server.server_port}/'
queries={
'哑铃推举':'坐姿哑铃推肩','哑铃肩推':'坐姿哑铃推肩','传统硬拉':'杠铃硬拉',
'保加利亚蹲':'哑铃保加利亚分腿蹲','保加利亚深蹲':'哑铃保加利亚分腿蹲',
'臀外展':'坐姿髋外展','臀内收':'坐姿髋内收','龙门架飞鸟':'飞鸟夹胸',
'蝴蝶机反向飞鸟':'反向飞鸟','蝴蝶机反向夹胸':'反向飞鸟','俯身飞鸟':'哑铃反向飞鸟',
'三头绳索下压':'绳索下压','农夫走':'农夫行走','腿举':'倒蹬','腿推':'倒蹬',
'腿伸展':'坐姿腿屈伸','坐姿划船':'坐姿绳索划船','山羊挺身':'罗马椅挺身','RDL':'罗马尼亚硬拉',
}
candidates=['下斜杠铃卧推','罗马椅挺身','哑铃前平举','窄距杠铃卧推','仰卧杠铃臂屈伸','仰卧起坐','俄罗斯转体','健腹轮','史密斯臀推','相扑硬拉','哑铃深蹲','坐姿提踵']
results=[]
def check(label,cond,info=''):
 results.append((label,bool(cond),str(info)))
 print('PASS' if cond else 'FAIL',label,'',info if not cond else '',flush=True)
try:
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path=os.environ['CHROMIUM_PATH'],args=['--no-sandbox','--disable-dev-shm-usage'])
  for width,theme in [(375,'light'),(390,'dark')]:
   c=b.new_context(viewport={'width':width,'height':790},is_mobile=True,has_touch=True,color_scheme=theme,service_workers='block')
   p=c.new_page();p.set_default_timeout(5000);remote=[];errors=[]
   c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else(remote.append(r.request.url),r.abort()))
   p.on('pageerror',lambda e:errors.append(str(e)))
   p.goto(url)
   if p.get_by_role('heading',name='怎么称呼你？').is_visible():complete_first_launch(p)
   p.get_by_role('button',name='添加动作',exact=True).click()
   dlg=p.get_by_role('dialog',name='选择动作',exact=True);expect(dlg).to_be_visible()
   search=dlg.get_by_role('searchbox');labels=dlg.locator('.movement-picker-body .list-title')
   for query,want in {**queries,**{n:n for n in candidates}}.items():
    search.fill(query)
    # React's controlled search updates synchronously by fill.
    rows=labels.all_text_contents()
    check(f'{width} {theme} {query} → {want}',bool(rows) and want in rows[0],rows[:8])
   for query in ['三头','腿举','卧推']:
    search.fill(query);rows=labels.all_text_contents()
    if query=='三头':good=bool(rows) and not any('提踵' in x for x in rows)
    elif query=='腿举':good=bool(rows) and rows[0]=='倒蹬' and not any('悬垂' in x for x in rows)
    else:good=bool(rows) and all('卧推' in x for x in rows)
    check(f'{width} {theme} {query} relevance',good,rows)
    if width==375 and query=='三头':p.screenshot(path=str(OUT/'search-triceps-light.png'),animations='disabled')
   for query in ['传统硬拉','保加利亚蹲','臀外展','农夫走']:
    search.fill(query)
    check(f'{width} {theme} {query} no duplicate creation',not dlg.locator('.picker-create').count())
   search.fill('下斜杠铃卧推')
   if labels.count() and '下斜杠铃卧推' in labels.first.inner_text():
    dlg.locator('.movement-picker-body .list-row').first.click()
    sheet=p.get_by_role('dialog',name='记组');expect(sheet).to_be_visible()
    check(f'{width} {theme} selected new action opens actual set sheet','下斜杠铃卧推' in sheet.inner_text(),sheet.inner_text())
    p.screenshot(path=str(OUT/f'new-bench-{width}-{theme}.png'),animations='disabled')
   check(f'{width} {theme} no network/errors and no horizontal overflow',not remote and not errors and p.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),(remote,errors))
   c.close()
  b.close()
finally:
 server.shutdown()
 (OUT/'report.json').write_text(json.dumps(results,ensure_ascii=False,indent=2))
if not all(r[1] for r in results):raise SystemExit(1)
