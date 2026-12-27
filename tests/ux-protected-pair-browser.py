"""Synthetic real-Chrome acceptance of the *already enrolled* old pair route.

Build with candidate flags. Network is intercepted before boot, no real
credentials/membership or live backend access is performed. Test the actual
first screen, direct switch, authenticated pull/push and fail-closed local UI.
"""
from copy import deepcopy
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from os import environ
from pathlib import Path
from threading import Thread
from time import time
from urllib.parse import urlparse
import json

from playwright.sync_api import sync_playwright, expect
from ux_first_launch import DB_KEY, legacy_document

CLOUD = 'easy-pro-cloud-v1'
MARKER = 'easy-pro-lite-v3-protected-pair-v1'
SESSION = 'easy-pro-v2-account-auth-v1'
LEASE = 'easy-pro-v2-account-lease-v1'
A = '11111111-1111-4111-8111-111111111111'
B = '22222222-2222-4222-8222-222222222222'
ENDPOINT = 'https://imamiqvdqyhhxbzabnao.supabase.co'
ROOM = 'synthetic-protected-room'
MARKER_VALUE = dict(format='easy-pro-v3-protected-pair', ownerId=A, roomKey=ROOM, endpoint=ENDPOINT)
CLOUD_VALUE = dict(roomKey=ROOM, endpoint=ENDPOINT, anonKey='sb_publishable_fixture',
                   offline=False, cursor=17, lastPushAt='', stamps={})

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_): pass

root = Path(__file__).resolve().parents[1]
server = ThreadingHTTPServer(('127.0.0.1', 0), partial(Quiet, directory=str(root / 'dist')))
Thread(target=server.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{server.server_port}/'
CORS = {'access-control-allow-origin': '*',
        'access-control-allow-methods': 'POST,GET,OPTIONS',
        'access-control-allow-headers': 'apikey,authorization,content-type'}
BRIDGE = """window.readyCalls=0;window.EasyProShell={markReady(){window.readyCalls++},setCanCloseLayer(){},setTheme(){}};"""

def raw(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(',', ':'))

def fixture():
    d = legacy_document('甲')
    d['profiles'].append({'id': 'synthetic-legacy-b', 'name': '乙'})
    d['plans'].append({**deepcopy(d['plans'][0]), 'id': 'scheme:default:synthetic-legacy-b',
                       'profileId': 'synthetic-legacy-b'})
    for i, p in enumerate(d['profiles']):
        d['sets'].append({'id': f'pair-test-set-{i}', 'profileId': p['id'],
            'day': '2026-12-23', 'createdAt': '2026-12-23T08:00:00.000Z',
            'updatedAt': '2026-12-23T08:00:00.000Z', 'movementId': 'preset:machine-curl',
            'movementName': '器械弯举', 'equipmentId': 'eq-07', 'mode': 'total',
            'weight': 17 + i, 'reps': 8, 'perSide': False, 'note': 'synthetic existing set'})
    return d

def run(browser, mode, width=375, theme='light'):
    d = fixture()
    source = raw(d)
    owner = B if mode == 'wrong-owner' else A
    lease = 'synthetic-test-lease'
    session = dict(tenant=ENDPOINT, user_id=owner, access_token='test-access-' + owner,
                   refresh_token='test-refresh-' + owner, expires_at=int(time()) + 3600,
                   lease=lease, must_change_password=False)
    seeded = {DB_KEY: source, CLOUD: raw(CLOUD_VALUE), LEASE: lease, SESSION: raw(session),
              MARKER: 'malformed-marker' if mode == 'bad-marker' else raw(MARKER_VALUE)}
    calls, unexpected, errors = [], [], []
    context = browser.new_context(viewport={'width':width, 'height':780}, color_scheme=theme,
                                  is_mobile=True, has_touch=True, device_scale_factor=1,
                                  service_workers='block')
    context.add_init_script(BRIDGE)
    # Persist marker and old local document before client startup. Reload must
    # not rewrite a changed cursor/device setting with the initial fixture.
    context.add_init_script("""(() => {
      if(location.hostname!=='127.0.0.1'||sessionStorage.getItem('__pairFixture'))return;
      const entries=%s;for(const [key,value] of Object.entries(entries))localStorage.setItem(key,value);
      sessionStorage.setItem('__pairFixture','yes');
    })()""" % raw(seeded))

    def route(r):
        req = r.request
        if req.url.startswith(URL):
            return r.continue_()
        target = urlparse(req.url)
        path = target.path
        # No network request is ever continued except loopback app assets.
        if req.method == 'OPTIONS':
            return r.fulfill(status=204, headers=CORS, body='')
        token = req.headers.get('authorization', '')
        body = req.post_data_json if req.method == 'POST' else None
        calls.append((path, token, body))
        def out(value, status=200):
            return r.fulfill(status=status, headers=CORS, json=value)
        if target.scheme != 'https' or target.netloc != urlparse(ENDPOINT).netloc or mode != 'valid' or token != 'Bearer test-access-' + A:
            unexpected.append((path, 'wrong session or route'))
            return out({'message':'denied fixture'},403)
        if path == '/auth/v1/user':
            return out({'id':A,'is_anonymous':False})
        if path == '/rest/v1/rpc/easy_v2_me':
            return out({'user_id':A,'name':'合成成员','role':'member','active':True,
                        'must_change_password':False,'activation_expired':False,'legacy_profile_id':None})
        if path == '/rest/v1/rpc/easy_v3_lite_pair_pull' and body == {'p_room_key':ROOM,'p_rev':17}:
            return out([])
        if path == '/rest/v1/rpc/easy_v3_lite_pair_push' and body.get('p_room_key') == ROOM and isinstance(body.get('p_items'),list):
            # The actual original pair packet retains both IDs and no data are sent
            # outside the synthetic intercepted route.
            set_ids = {item['id'] for item in body['p_items'] if item.get('kind')=='set'}
            if set_ids != {row['id'] for row in d['sets']}:
                unexpected.append((path,'missing original synthetic set IDs'))
                return out({'message':'bad IDs'},400)
            return out({'applied':len(body['p_items']),'kept':0})
        unexpected.append((path,'unknown endpoint or body'))
        return out({'message':'denied fixture'},403)
    context.route('**/*', route)
    page = context.new_page()
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.set_default_timeout(12000)
    storage = lambda key: page.evaluate('k=>localStorage.getItem(k)',key)
    try:
        page.goto(URL)
        alpha = page.get_by_role('button',name='切换训练人，当前：甲',exact=True)
        beta = page.get_by_role('button',name='切换训练人，当前：乙',exact=True)
        expect(alpha).to_be_visible()
        page.wait_for_function('window.readyCalls>0')
        expect(page.get_by_role('heading',name='怎么称呼你？')).to_have_count(0)
        expect(page.get_by_role('dialog')).to_have_count(0)
        assert storage(DB_KEY) == source
        alpha.click();expect(beta).to_be_visible();expect(page.get_by_role('dialog')).to_have_count(0)
        beta.click();expect(alpha).to_be_visible();expect(page.get_by_role('dialog')).to_have_count(0)
        assert storage(DB_KEY) == source
        page.get_by_role('button',name='设置',exact=True).click()
        page.get_by_role('button',name='数据与同步',exact=False).click()
        expect(page.get_by_text('双人训练同步',exact=True)).to_be_visible()
        if mode == 'valid':
            expect(page.locator('.sync-settings-state')).to_have_text('已同步',timeout=20000)
            assert any(path.endswith('/easy_v3_lite_pair_pull') for path,_,_ in calls)
            assert any(path.endswith('/easy_v3_lite_pair_push') for path,_,_ in calls)
            assert json.loads(storage(CLOUD))['cursor'] == 17
            assert json.loads(storage(CLOUD))['lastPushAt']
        else:
            # This page has a configured room, but the local authorization
            # is invalid. The error/blocked state must be visible, not fallback.
            if mode == 'bad-marker':
                expect(page.locator('.sync-settings-state')).to_have_text('待核对')
                expect(page.get_by_text('原同步待核对，训练记录保留。',exact=True)).to_be_visible()
            else:
                expect(page.locator('.sync-settings-state')).to_have_text('同步失败')
                expect(page.get_by_role('alert').filter(has_text='双人同步授权')).to_be_visible()
            assert not calls
            assert storage(CLOUD) == seeded[CLOUD]
        assert not unexpected, unexpected
        assert not errors, errors
        assert all('/easy_lite_pull' not in path and '/easy_lite_push' not in path for path,_,_ in calls)
        assert storage(DB_KEY) == source
        assert storage(MARKER) == seeded[MARKER]
        assert storage(SESSION) == seeded[SESSION]
        assert storage(LEASE) == seeded[LEASE]
        # Reload proves the marker remains routed to the protected host.
        page.reload();expect(alpha).to_be_visible()
        expect(page.get_by_role('dialog')).to_have_count(0)
        assert storage(DB_KEY) == source and storage(MARKER) == seeded[MARKER]
        assert not unexpected and not errors
        print(f'PASS protected pair {mode} {width}px {theme}; direct switch, exact local history, no public RPC',flush=True)
    finally:
        context.close()

try:
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=environ.get('CHROMIUM_PATH') or None,
                                     args=['--no-sandbox','--disable-dev-shm-usage'])
        run(browser,'valid',320,'light')
        run(browser,'valid',430,'dark')
        run(browser,'bad-marker')
        run(browser,'wrong-owner')
        browser.close()
finally:
    server.shutdown();server.server_close()
