"""A completed pull with an unresolved write is not 'synced'. Loopback and synthetic responses only."""
import os,json
from pathlib import Path
from functools import partial
from threading import Thread
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from playwright.sync_api import sync_playwright,expect
from ux_first_launch import seed_legacy,legacy_document
from browser_rpc_fixture import RPC_ENDPOINT
class Silent(SimpleHTTPRequestHandler):
    def log_message(self,*a): pass
def run():
    dist=Path(os.environ.get('DIST_DIR',Path(__file__).resolve().parents[1]/'dist'))
    server=ThreadingHTTPServer(('127.0.0.1',0),partial(Silent,directory=str(dist)))
    Thread(target=server.serve_forever,daemon=True).start()
    url=f'http://127.0.0.1:{server.server_port}/'
    captures=Path(os.environ['SCREENSHOT_DIR']) if os.environ.get('SCREENSHOT_DIR') else None
    if captures: captures.mkdir(parents=True,exist_ok=True)
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'),args=['--no-sandbox'])
            for mode,expected in [('ok','本机已同步'),('error','同步失败'),('stall','同步中'),('conflict','同步有冲突')]:
                c=browser.new_context(viewport={'width':360,'height':780},has_touch=True,is_mobile=True,service_workers='block',reduced_motion='reduce',color_scheme='dark' if mode in ('error','conflict') else 'light')
                c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
                p=c.new_page();doc=legacy_document('合成测试')
                row={'id':'synthetic-set','profileId':doc['profiles'][0]['id'],'movementId':'preset:bench-press','movementName':'卧推','mode':'total','weight':20,'reps':6,'day':'2026-12-25','updatedAt':'2026-12-25T03:00:00.000Z'}
                doc['sets']=[row]
                if mode=='conflict': doc['_syncPending']={'set:synthetic-set':True}
                remote={'kind':'set','item_id':row['id'],'rev':8,'deleted':False,'updated_at':row['updatedAt'],'payload':{**row,'reps':9}}
                seed_legacy(p,doc)
                p.add_init_script("""(([endpoint,mode,remote])=>{
                  localStorage.setItem('easy-pro-cloud-v1',JSON.stringify({endpoint,anonKey:'fixture',roomKey:'synthetic-room',cursor:7,lastPushAt:'2026-12-26T00:00:00.000Z',stamps:{}}))
                  const orig=window.fetch;window.fetch=(url,opts)=>{
                    if(!String(url).startsWith(endpoint+'/rest/v1/rpc/easy_lite_'))return orig(url,opts)
                    if(mode==='error')return Promise.reject(new TypeError('Failed to fetch'))
                    if(mode==='stall')return new Promise(()=>{})
                    const body=JSON.parse(opts.body);
                    const data=String(url).endsWith('_pull')?(mode==='conflict' && body.p_rev<8?[remote]:[]):{applied:body.p_items.length,kept:0}
                    return Promise.resolve({ok:true,json:()=>Promise.resolve(data)})
                  }
                })(%s)"""%json.dumps([RPC_ENDPOINT,mode,remote]))
                p.goto(url);p.get_by_role('button',name='设置',exact=True).click()
                main=p.locator('[data-settings-view=main]');simple=main.get_attribute('data-simple-sharing')=='true'
                main.get_by_text('账号与备份' if simple else '数据与同步',exact=True).click()
                status=p.locator('.sync-settings-state')
                if mode=='conflict':p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1'))._syncPending?.['set:synthetic-set']===true")
                if captures:
                    p.wait_for_timeout(220)
                    p.screenshot(path=str(captures/(mode+'.png')),animations='disabled')
                expect(status).to_have_text(expected,timeout=10000)
                if mode=='ok':expect(p.get_by_text('对方接收未核验。',exact=True)).to_be_visible()
                else:expect(status).not_to_have_class(__import__('re').compile(r'is-ok'))
                if mode=='conflict':assert p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets[0].reps")==6
                assert p.locator('.drawer-body').evaluate('el=>el.scrollWidth<=el.clientWidth+1')
                c.close();print('PASS',mode,expected,flush=True)
            browser.close()
    finally:server.shutdown()
if __name__=='__main__':run()
