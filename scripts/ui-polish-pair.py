"""Match unmodified Chromium PNG captures. Reject mismatched/missing evidence.
Render side by side, byte-preserving source pixels, always in before → after order.
"""
import argparse, hashlib, json
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ap=argparse.ArgumentParser()
for arg in ('before','after','out'): ap.add_argument('--'+arg,required=True,type=Path)
a=ap.parse_args(); a.out.mkdir(parents=True,exist_ok=True)
def load(path):
    m=json.loads((path/'measurements.json').read_text())
    return m,{r['file']:r for r in m['results']}
base,bfiles=load(a.before);candidate,cfiles=load(a.after)
if base['failures'] or candidate['failures']:raise SystemExit('Unresolved flow failure; do not publish paired evidence.')
if bfiles.keys()!=cfiles.keys():raise SystemExit(f'Missing matched scenes: {sorted(bfiles.keys() ^ cfiles.keys())}')
def font(size):
    for name in ('DejaVuSans.ttf','LiberationSans-Regular.ttf'):
        try:return ImageFont.truetype(name,size)
        except OSError:pass
    return ImageFont.load_default()
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
result=[]
for fname in sorted(bfiles):
    bp=a.before/fname;cp=a.after/fname
    with Image.open(bp) as bi, Image.open(cp) as ci:
        if bi.size!=ci.size:raise SystemExit('Viewport mismatch: '+fname)
        w,h=bi.size;canvas=Image.new('RGB',(w*2+36,h+88),'#eeece7');draw=ImageDraw.Draw(canvas)
        draw.text((12,8),fname[:-4],font=font(17),fill='#22211e')
        draw.text((12,39),'Before',font=font(18),fill='#57534b');draw.text((w+24,39),'After',font=font(18),fill='#24231e')
        canvas.paste(bi,(12,70));canvas.paste(ci,(w+24,70));canvas.save(a.out/fname)
        result.append({'file':fname,'sourceSize':list(bi.size),'beforeSha256':sha(bp),'afterSha256':sha(cp)})
(a.out/'pairs.json').write_text(json.dumps({'beforeBuild':base['build'],'afterBuild':candidate['build'],
    'rendering':'original portrait crops unscaled, same fixture and CSS viewport per pair','pairs':result},indent=2))
print('Matched',len(result),'actual browser scenes')
# Self-contained, mobile-friendly catalogue; no analytics, scripts or remote assets.
from html import escape
labels=['首次打开','训练方式','自由训练首页','选择动作','未填重量','短视口输入','保存后重开','数据：一组待补','训练历史','数据：补齐后','通用地图入口','设置','备份与恢复','反馈','关于','选择计划','计划已应用','计划训练：一组','真实休息日','旧双人训练','旧双人管理','旧器械地图','放大地图文字','放大数据文字','一千条历史','大量历史明细']
centers=('01-welcome-375-light','03-free-home-320-dark','04-movement-picker-320-dark','05-set-empty-weight-375-light','07-free-saved-320-dark','08-data-pending-320-dark','10-data-complete-375-light','11-map-generic-375-light','13-backup-375-light','18-plan-one-set-375-light','19-plan-rest-375-light','20-legacy-train-430-light')
names={Path(item['file']).stem:item['file'] for item in result}
def desc(name):
    ix=int(name[:2])-1
    return f'{labels[ix]} · {name.split("-")[-2]} px · '+('深色' if name.endswith('-dark') else '浅色')
cards=''.join(f'<figure><figcaption>{escape(desc(n))}</figcaption><a href="{escape(names[n])}"><img loading="lazy" src="{escape(names[n])}" alt="{escape(desc(n))}，左改前、右改后"></a></figure>' for n in centers if n in names)
links=''.join(f'<li><a href="{escape(f)}">{escape(desc(n))}</a></li>' for n,f in names.items())
(a.out/'index.html').write_text('''<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Easy Pro Lite · 界面对照</title><style>:root{color-scheme:light dark}*{box-sizing:border-box}body{margin:0 auto;max-width:1060px;padding:28px 16px;font:16px/1.6 system-ui,sans-serif}header{margin-bottom:24px}h1{font-size:26px}figure{margin:0 0 28px}figcaption{font-weight:650;padding:5px 0}img{width:100%;height:auto;display:block}section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,380px),1fr));gap:20px}a{color:inherit}li{padding:3px}summary{cursor:pointer}</style><header><h1>Easy Pro Lite · 真实界面对照</h1><p>左边是改前，右边是改后。相同日期、相同视口、相同合成档案；原始画面未裁切。点图可查看原尺寸。</p><small>这是浏览器实测，不是安卓真机验收。</small></header><section>'''+cards+'</section><details><summary>查看全部 '+str(len(result))+' 组</summary><ol>'+links+'</ol></details></html>',encoding='utf-8')
