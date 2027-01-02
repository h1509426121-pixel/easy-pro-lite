"""Offline touch regression against dist/. Set MUSCLE_SHOTS=1 for captures."""
import os
import re
import shutil
from datetime import datetime, timedelta, timezone
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import expect, sync_playwright
from ux_first_launch import legacy_document, seed_legacy, complete_first_launch


DIST = Path(__file__).resolve().parents[1] / 'dist'
NOW = datetime.fromisoformat('2026-12-29T13:30:00+08:00')
STORE = 'easy-pro-store-v1'


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


def training_document(learned=False):
    """One local profile. All measurements and times below are synthetic."""
    doc = legacy_document('小林')
    profile = doc['profiles'][0]
    profile['gymMode'] = 'generic'

    def exercise(hours_ago, slug, name, kg, reps, rir):
        # Each exercise ends at the indicated time. Three minutes between sets.
        end = NOW - timedelta(hours=hours_ago)
        for index, count in enumerate(reps, start=1):
            when = end - timedelta(minutes=3 * (len(reps) - index))
            instant = when.astimezone(timezone.utc).isoformat().replace('+00:00', 'Z')
            doc['sets'].append({
                'id': f'fixture-{slug}-{hours_ago}-{index}', 'profileId': profile['id'],
                'day': when.date().isoformat(), 'createdAt': instant, 'updatedAt': instant,
                'performedAt': instant, 'recordedAt': instant, 'timezone': 'Asia/Shanghai',
                'timeAccuracy': 'exact', 'recordSource': 'live', 'schemaVersion': 2,
                'movementId': 'preset:' + slug, 'movementName': name, 'equipmentId': '',
                'loadContext': 'standard-free-weight' if slug == 'bench-press' else 'machine:' + name,
                'setType': 'work', 'setIndex': index, 'mode': 'total', 'perSide': False,
                'weight': kg, 'weightUnit': 'kg', 'reps': count, 'rir': rir, 'note': '',
            })

    if learned:
        # Alternating rest intervals. No RIR or questionnaire required.
        hours = 2
        for visit in reversed(range(14)):
            exercise(hours, 'bench-press', '平板杠铃卧推', 75, [7 if visit and visit % 2 == 0 else 10] * 5, None)
            hours += 96 if visit % 2 else 44
        return doc

    # Three earlier sessions establish a comparable baseline outside the 7-day window.
    exercise(528, 'bench-press', '平板杠铃卧推', 65, [10, 10, 9, 9], 2)
    exercise(360, 'bench-press', '平板杠铃卧推', 65, [10, 10, 9, 8], 2)
    exercise(192, 'bench-press', '平板杠铃卧推', 65, [9, 9, 8, 8], 2)
    exercise(124, 'leg-extension', '坐姿腿屈伸', 45, [12, 12, 11, 10], 3)
    exercise(123.5, 'machine-hip-thrust', '器械臀桥', 60, [10, 10, 10, 9], 2)
    exercise(123, 'machine-calf-raise', '器械提踵', 40, [15, 14, 12], 3)
    exercise(100, 'lat-pulldown', '高位下拉', 40, [12, 11, 10], 2)
    exercise(99.5, 'seated-cable-row', '坐姿绳索划船', 35, [12, 12, 10], 2)
    exercise(18.5, 'cable-lateral-raise', '绳索侧平举', 5, [12, 12, 11, 11, 10], 2)
    exercise(18, 'seated-leg-curl', '坐姿腿弯举', 30, [12, 12, 11, 10, 10], 2)
    exercise(2, 'bench-press', '平板杠铃卧推', 65, [8, 8, 7, 7, 6, 6, 6, 5], 1)
    return doc


def check_layout(panel):
    # The sheet is vertically scrollable. Horizontal overflow, text truncation
    # and muscle geometry outside its SVG viewBox are never necessary.
    failures = panel.evaluate("""root => {
        const bad = []
        const sheet = root.closest('.sheet-body')
        for (const el of [document.documentElement, sheet, root, ...root.querySelectorAll('*')]) {
            if (!(el instanceof HTMLElement) || !el.clientWidth || el.hidden) continue
            const box = el.getBoundingClientRect()
            if (box.left < -1 || box.right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 1)
                bad.push(['width',el.className,box.left,box.right,el.scrollWidth,el.clientWidth])
            if (['clip','hidden'].includes(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1)
                bad.push(['height',el.className,el.scrollHeight,el.clientHeight])
        }
        for (const part of root.querySelectorAll('.mr-figures svg [data-muscle]')) {
            const svg = part.ownerSVGElement.getBoundingClientRect()
            const b = part.getBoundingClientRect()
            if (b.left < svg.left - 1 || b.top < svg.top - 1 || b.right > svg.right + 1 || b.bottom > svg.bottom + 1)
                bad.push(['svg',part.dataset.muscle])
        }
        return bad
    }""")
    assert not failures, failures


def tap_muscle(page, figures, name):
    # The midpoint between a pair of left/right muscle paths can hit empty
    # space. Pick a painted interior point, then use a real touch event.
    region = figures.locator(f'svg [data-muscle="{name}"]').first
    expect(region).to_be_visible()
    region.scroll_into_view_if_needed()
    point = region.evaluate("""el => {
        const b = el.getBoundingClientRect()
        const hits = (x, y) => document.elementFromPoint(x, y)?.closest('[data-muscle]') === el
        for (const u of [.5,.25,.75,.35,.65,.15,.85])
            for (const v of [.5,.35,.65,.25,.75]) {
                const x = Math.round(b.left + b.width * u), y = Math.round(b.top + b.height * v)
                if (hits(x,y) && hits(x-1,y) && hits(x+1,y)) return [x,y]
            }
        return null
    }""")
    assert point, f'No accessible touch point on {name}'
    expect(region).to_have_attribute('aria-label', re.compile('^' + name + '，'))
    page.touchscreen.tap(*point)
    expect(region).to_have_attribute('aria-pressed', 'true')


def run_case(browser, origin, width, height, platform, theme, shots, learned=False):
    with browser.new_context(
        viewport={'width': width, 'height': height}, device_scale_factor=2,
        has_touch=True, is_mobile=True, color_scheme=theme, locale='zh-CN',
        timezone_id='Asia/Shanghai', service_workers='block',
    ) as ctx:
        ctx.route('**/*', lambda r: r.continue_() if r.request.url.startswith(origin) else r.abort())
        page = ctx.new_page()
        page.set_default_timeout(8000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.clock.set_fixed_time(NOW)
        doc = training_document(learned)
        seed_legacy(page, doc)
        page.goto(origin)
        page.get_by_role('button', name='数据', exact=True).tap()
        page.get_by_role('button', name='肌群与恢复', exact=True).tap()
        sheet = page.get_by_role('dialog', name='肌群与恢复')
        expect(sheet.get_by_role('heading', name='肌群与恢复', exact=True)).to_be_visible()
        expect(page.locator('html')).to_have_attribute('data-theme', theme)
        panel = sheet.locator('.mr-panel')
        figures = panel.locator('.mr-figures')
        expect(figures).to_be_visible()
        expect(figures.get_by_role('group', name='正面肌群')).to_be_visible()
        expect(figures.get_by_role('group', name='背面肌群')).to_be_visible()
        page.evaluate('document.fonts.ready')
        sheet.evaluate('(s) => Promise.all(s.getAnimations().map(a => a.finished))')
        if learned:
            tap_muscle(page, figures, '胸大肌')
            detail = sheet.locator('.mr-detail')
            detail.locator('.mr-detail-advanced > summary').tap()
            interval = detail.locator('.mr-interval')
            expect(interval).to_contain_text('个人间隔估计略长')
            expect(interval).to_contain_text('可比记录 12 次')
            expect(interval).to_contain_text('复核 6 次')
            expect(interval).to_contain_text(re.compile('44和96小时'))
            expect(detail).not_to_contain_text('半衰期')
            interval.scroll_into_view_if_needed()
            expect(interval).to_be_in_viewport(ratio=0.99)
            check_layout(panel)
            if shots:
                page.screenshot(path=shots / f'personal-{width}-{theme}.png', animations='disabled')
            assert page.evaluate('(key) => JSON.parse(localStorage.getItem(key)).sets', STORE) == doc['sets']
            assert not errors, errors
            print(f'PASS {platform} {width}×{height} {theme}, learned intervals without RIR', flush=True)
            return
        states = figures.locator('[data-muscle]').evaluate_all(
            "areas => Object.fromEntries(areas.map(a => [a.dataset.muscle, a.dataset.state]))")
        assert set(states.values()) == {'high', 'recovering', 'ready', 'unknown'}, states
        assert len(states) == 22, states
        assert states['胸大肌'] == 'high' and states['股四头肌'] == 'ready', states
        expect(figures).to_be_in_viewport(ratio=0.99)
        check_layout(panel)

        def capture(label):
            if shots:
                page.screenshot(path=shots / f'{platform}-{width}-{theme}-{label}.png', animations='disabled')

        capture('overview')
        for name, label in [('胸大肌', 'chest'), ('腘绳肌', 'hamstrings')]:
            tap_muscle(page, figures, name)
            detail = sheet.locator('.mr-detail')
            expect(detail).to_be_visible()
            expect(detail).to_contain_text(name)
            expect(detail).to_contain_text(re.compile(r'近\s*7\s*天'))
            detail.scroll_into_view_if_needed()
            expect(detail).to_be_in_viewport(ratio=0.99)
            check_layout(panel)
            capture(label)
        panel.get_by_role('button', name='全部肌群', exact=True).tap()
        expect(panel.locator('.mr-row')).to_have_count(23)
        panel.locator('.mr-row').filter(has_text='其他').tap()
        expect(sheet.locator('.mr-detail')).to_contain_text('数据不足')
        check_layout(panel)
        # No navigation or reload. After a suspended offline tab wakes up, all
        # three time-dependent states must be visible from the same open sheet.
        ctx.set_offline(True)
        chest = figures.locator('[data-muscle="胸大肌"]').first
        for hours, event, state in [(24, 'visibilitychange', 'recovering'), (96, 'resume', 'ready')]:
            when = NOW + timedelta(hours=hours)
            page.clock.set_fixed_time(when)
            page.evaluate('e => document.dispatchEvent(new Event(e))', event)
            expect(panel.locator('.mr-intro time')).to_have_attribute('datetime', when.date().isoformat())
            expect(chest).to_have_attribute('data-state', state)
        sheet.get_by_role('button', name='关闭', exact=True).tap()
        expect(sheet).to_have_count(0)
        assert page.evaluate('(key) => JSON.parse(localStorage.getItem(key)).sets', STORE) == doc['sets']
        assert not errors, errors
        print(f'PASS {platform} {width}×{height} {theme}, chest and hamstring taps, unchanged work sets', flush=True)


def run_recording(browser, origin):
    """Only the normal set editor writes data. The recovery panel is read-only."""
    with browser.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True,
                             timezone_id='Asia/Shanghai', service_workers='block') as ctx:
        ctx.route('**/*', lambda r: r.continue_() if r.request.url.startswith(origin) else r.abort())
        page = ctx.new_page()
        page.set_default_timeout(6000)
        page.clock.install(time=NOW)
        doc=legacy_document('合成训练人')
        doc['profiles'][0]['gymMode']='generic'
        seed_legacy(page,doc)
        page.goto(origin)
        expect(page.get_by_role('button',name='设置',exact=True)).to_be_visible()

        def button(root, name):
            return root.get_by_role('button', name=name, exact=True)

        form = page.locator('.record-set-sheet')
        button(page, '平板杠铃卧推，记一组').tap()
        for i in range(2):
            if i:
                button(page, '平板杠铃卧推，记一组').tap()
            form.get_by_role('spinbutton', name='重量').fill('60')
            form.get_by_role('spinbutton', name='次数').fill('8')
            form.locator('.set-save').tap()
            expect(form).not_to_be_visible()
        button(page, '数据').tap()

        def inspect(n, state):
            button(page, '肌群与恢复').tap()
            panel = page.locator('.mr-panel')
            expect(panel.locator('[data-muscle="胸大肌"]').first).to_have_attribute('data-state', state)
            tap_muscle(page, panel.locator('.mr-figures'), '胸大肌')
            expect(panel.locator('.mr-count')).to_contain_text(f'主练 {n} 组')
            detail = panel.locator('.mr-detail')
            expect(detail.locator('.mr-detail-advanced')).not_to_have_attribute('open', '')
            detail.locator('.mr-detail-advanced > summary').tap()
            points = detail.locator('.mr-trends').inner_text()
            button(page.get_by_role('dialog', name='肌群与恢复'), '关闭').tap()
            expect(panel).not_to_be_visible()
            return points

        before = inspect(2, 'recovering')
        for deleting in (False, True):
            button(page, '训练历史').tap()
            history = page.get_by_role('dialog', name='训练历史')
            history.get_by_role('button', name=re.compile('^编辑 .*平板杠铃卧推')).first.tap()
            if deleting:
                button(form, '删除').tap()
                button(form, '确认删除').tap()
            else:
                form.get_by_role('spinbutton', name='次数').fill('16')
                form.locator('.set-save').tap()
            expect(form).not_to_be_visible()
            button(history, '关闭').tap()
            if deleting:
                inspect(1, 'unknown')
            else:
                assert inspect(2, 'recovering') != before
        print('PASS create, edit and delete via the set editor without RIR or extra steps', flush=True)



def run_detail_boundaries(browser, origin):
    # Latest observed groups are unresolved; yesterday's valid session remains
    # the source of the estimate. Neither count may replace the other.
    doc = training_document()
    for row in doc['sets']:
        if row['day'] == NOW.date().isoformat():
            row['note'] = '待确认'
    for i, (slug, name) in enumerate([
        ('machine-chest-press', '坐姿器械推胸'), ('pec-deck-fly', '蝴蝶机夹胸'),
        ('cable-fly', '绳索夹胸'), ('smith-bench-press', '史密斯卧推'),
    ]):
        when = NOW - timedelta(days=1, minutes=4*i)
        stamp = when.astimezone(timezone.utc).isoformat()
        doc['sets'].append(dict(doc['sets'][0], id='ui-stream-'+slug, movementId='preset:'+slug,
            movementName=name, day=when.date().isoformat(), performedAt=stamp, recordedAt=stamp,
            updatedAt=stamp, createdAt=stamp, note=''))
    with browser.new_context(viewport={'width':320,'height':640}, has_touch=True, is_mobile=True,
                             timezone_id='Asia/Shanghai', service_workers='block') as ctx:
        ctx.route('**/*', lambda r: r.continue_() if r.request.url.startswith(origin) else r.abort())
        page=ctx.new_page()
        page.clock.set_fixed_time(NOW)
        seed_legacy(page,doc)
        page.goto(origin)
        page.get_by_role('button',name='数据',exact=True).click()
        page.get_by_role('button',name='肌群与恢复',exact=True).click()
        panel=page.locator('.mr-panel')
        tap_muscle(page,panel.locator('.mr-figures'),'胸大肌')
        detail=panel.locator('.mr-detail')
        expect(detail.locator('.mr-count')).to_be_visible()
        panel.get_by_role('button',name='全部肌群',exact=True).click()
        row=panel.locator('.mr-row').filter(has_text='胸大肌')
        row.click()
        expect(detail.get_by_role('button',name='收起肌群详情')).to_be_focused()
        detail.locator('.mr-detail-advanced>summary').click()
        expect(detail.locator('.mr-detail-advanced time').first).to_have_attribute('datetime', '2026-12-29')
        expect(detail.locator('.mr-detail-advanced time').nth(1)).to_have_attribute('datetime', '2026-12-28')
        detail.locator('.mr-performance-advanced>summary').click()
        expect(detail.locator('.mr-performance-advanced .mr-action')).to_have_count(5)
        detail.get_by_role('button',name='收起肌群详情').click()
        expect(row).to_be_focused()
        assert page.evaluate('(key) => JSON.parse(localStorage.getItem(key)).sets', STORE) == doc['sets']
        print('PASS repeated selection, true estimate date, all five streams and unchanged records', flush=True)

def main():
    path = os.environ.get('MUSCLE_SHOTS')
    shots = Path('/workspace/scratch/muscle-shots' if path == '1' else path) if path else None
    if shots:
        shots.mkdir(parents=True, exist_ok=True)
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Quiet, directory=str(DIST))) as server:
        origin = f'http://127.0.0.1:{server.server_port}/'
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as pw:
                chromium = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH') or shutil.which('chromium'),
                                             args=['--no-sandbox', '--disable-dev-shm-usage'])
                run_detail_boundaries(chromium, origin)
                run_recording(chromium, origin)
                webkit = os.getenv('WEBKIT_PATH')
                if webkit or Path(pw.webkit.executable_path).is_file():
                    ios = pw.webkit.launch(executable_path=webkit)
                    ios_name = 'ios-size-webkit'
                else:
                    ios = chromium
                    ios_name = 'ios-size-chromium-emulation'
                for theme in ['light', 'dark']:
                    run_case(chromium, origin, 360, 800, 'android-chromium-emulation', theme, shots)
                    run_case(ios, origin, 390, 844, ios_name, theme, shots)
                    run_case(chromium, origin, 360, 800, 'android-chromium-emulation', theme, shots, learned=True)
                    run_case(ios, origin, 390, 844, ios_name, theme, shots, learned=True)
                if ios is not chromium:
                    ios.close()
                chromium.close()
        finally:
            server.shutdown()


if __name__ == '__main__':
    main()
