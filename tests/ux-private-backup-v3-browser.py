"""Synthetic E2E for the v3 opt-in personal backup candidate.
Build with VITE_EASY_ACCOUNT_PARTNER_V2=true and VITE_EASY_PRIVATE_BACKUP_V3=true.
All non-loopback browser requests are fulfilled/denied by the fixture; no real credentials or DB.
"""
from copy import deepcopy
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from os import environ
from pathlib import Path
from threading import Thread
from urllib.parse import urlparse
import json
import uuid

from playwright.sync_api import sync_playwright, expect
from ux_first_launch import complete_first_launch


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


ROOT = Path(__file__).resolve().parents[1]
server = ThreadingHTTPServer(('127.0.0.1', 0), partial(Quiet, directory=str(ROOT / 'dist')))
Thread(target=server.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{server.server_port}/'
DB = 'easy-pro-store-v1'
PREF = 'easy-pro-v3-backup-enabled'
JOURNAL = 'easy-pro-v3-private-backup-journal'
CACHE = 'easy-pro-lite-v3-offline-owner-v1'
ORIGIN = 'easy-pro-lite-v3-guest-origin-v1'
FENCE = 'easy-pro-lite-v3-guest-adopted-owner'
A = str(uuid.uuid4())
B = str(uuid.uuid4())
PHONES = {'11111111111': A, '22222222222': B}
EMAILS = {A: 'synthetic-cloud-a@example.invalid', B: 'synthetic-cloud-b@example.invalid'}
PASSWORD = 'synthetic-only-test-password'
NAME = '云备份测试甲'
NAMES = {A: '初始数字账号甲', B: '另一个账号'}
registered = {B}
snapshots = {uid: {'owner_id': uid, 'revision': '0', 'document': None} for uid in (A, B)}
receipts = {}
calls = []
unknown = []
page_errors = []
wrong_owner_for = set()
headers = {'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST,GET,OPTIONS',
           'access-control-allow-headers': 'apikey,authorization,content-type'}


def scoped(uid, logical=DB):
    return f'easy-pro-lite-account-v2:{uid}:{logical}'


def raw(page, key):
    return page.evaluate('key => localStorage.getItem(key)', key)


def doc(page, key):
    value = raw(page, key)
    return json.loads(value) if value is not None else None


def rpc_calls(name=None, actor=None):
    return [call for call in calls if (name is None or call['path'].endswith('/' + name))
            and (actor is None or call['actor'] == actor)]


def uploads():
    return rpc_calls('easy_v3_lite_backup_put')


def no_partner_mutations():
    allowed_read = {'easy_v2_partners', 'easy_v2_mutual_list',
                    'easy_v2_partner_link_list', 'easy_v2_lite_partner_pull'}
    for call in calls:
        rpc = call['path'].rsplit('/', 1)[-1]
        if any(word in rpc for word in ('partner', 'mutual', '_pair_')):
            assert rpc in allowed_read, call


def fulfill(route):
    request = route.request
    if request.url.startswith(URL):
        return route.continue_()
    # Preflight and fake server responses never use the network.
    if request.method == 'OPTIONS':
        return route.fulfill(status=204, headers=headers, body='')
    path = urlparse(request.url).path
    body = request.post_data_json if request.method == 'POST' else {}
    token = request.headers.get('authorization', '').removeprefix('Bearer ')
    actor = token.removeprefix('test-access-') if token.startswith('test-access-') else None
    calls.append({'path': path, 'actor': actor, 'body': deepcopy(body)})

    def out(value, status=200):
        return route.fulfill(status=status, json=value, headers=headers)

    def grant(uid):
        return {'access_token': 'test-access-' + uid, 'refresh_token': 'test-refresh-' + uid,
                'expires_in': 3600, 'user': {'id': uid, 'is_anonymous': False}}

    if path == '/functions/v1/easy-phone-auth':
        uid = PHONES.get(body.get('phone'))
        if uid is None:
            return out({'message': 'ACCOUNT_NOT_FOUND'}, 404)
        if body.get('action') == 'register':
            assert uid not in registered and body.get('password') == PASSWORD
            registered.add(uid)
            return out({'ok': True, 'status': 200})
        if body.get('action') == 'resolve' and uid in registered:
            return out({'ok': True, 'status': 200, 'email': EMAILS[uid]})
        return out({'message': 'ACCOUNT_NOT_FOUND'}, 404)
    if path == '/auth/v1/token':
        if body.get('refresh_token'):
            uid = str(body['refresh_token']).removeprefix('test-refresh-')
        else:
            uid = next((key for key, val in EMAILS.items() if val == body.get('email')), None)
            if body.get('password') != PASSWORD:
                uid = None
        return out(grant(uid)) if uid in registered else out({'message': 'invalid_credentials'}, 400)
    if actor not in registered:
        unknown.append((path, 'unauthenticated'))
        return out({'message': 'SESSION_REQUIRED'}, 403)
    if path == '/auth/v1/user':
        return out({'id': actor, 'is_anonymous': False})
    if path == '/auth/v1/logout':
        return out({})
    if not path.startswith('/rest/v1/rpc/'):
        unknown.append(path)
        return out({'message': 'unexpected route'}, 404)
    rpc = path.rsplit('/', 1)[-1]
    if rpc == 'easy_v2_me':
        return out({'user_id': actor, 'name': NAMES[actor], 'role': 'member',
                    'legacy_profile_id': None, 'must_change_password': False, 'activation_expired': False})
    if rpc == 'easy_v3_lite_set_name':
        assert set(body) == {'p_name'}
        NAMES[actor] = body['p_name']
        return out({'owner_id': actor, 'display_name': NAMES[actor]})
    if rpc == 'easy_v3_lite_backup_get':
        return out(deepcopy(snapshots[A] if actor in wrong_owner_for else snapshots[actor]))
    if rpc == 'easy_v3_lite_backup_put':
        assert set(body) == {'p_expected_revision', 'p_operation_id', 'p_document'}
        operation = str(uuid.UUID(body['p_operation_id']))
        before = snapshots[actor]
        receipt = receipts.get((actor, operation))
        if receipt:
            assert body == receipt['body'], 'retry changed exact request'
            return out({'owner_id': actor, 'revision': receipt['revision'],
                        'status': 'already', 'operation_id': operation})
        candidate = body['p_document']
        assert len(candidate['profiles']) == 1 and candidate['profiles'][0]['id'] == actor
        for field in ('sets', 'sports', 'bodyStats', 'plans', 'activities'):
            assert all(item['profileId'] == actor for item in candidate[field]), field
        assert PASSWORD not in json.dumps(candidate)
        if body['p_expected_revision'] != before['revision']:
            return out({'owner_id': actor, 'revision': before['revision'],
                        'status': 'conflict', 'operation_id': operation})
        revision = str(int(before['revision']) + 1)
        snapshots[actor] = {'owner_id': actor, 'revision': revision, 'document': deepcopy(candidate)}
        receipts[(actor, operation)] = {'body': deepcopy(body), 'revision': revision}
        return out({'owner_id': actor, 'revision': revision, 'status': 'applied', 'operation_id': operation})
    if rpc == 'easy_v2_partners':
        return out([])
    if rpc in ('easy_v2_mutual_list', 'easy_v2_partner_link_list'):
        return out({'owner_id': actor, 'requests': []})
    if rpc == 'easy_v2_lite_partner_pull':
        return out({'owner_id': actor, 'records': [], 'server_cursor': body.get('p_after', '0')})
    # Unexpected mutations fail closed and make the suite fail at the end.
    unknown.append((actor, rpc))
    return out({'message': 'unexpected RPC'}, 404)


def wait_until(page, predicate, reason, steps=100):
    for _ in range(steps):
        if predicate():
            return
        page.wait_for_timeout(100)
    raise AssertionError(reason)


def no_extra_pill(page):
    expect(page.locator('.switch-pill')).to_have_count(0)


def new_context(browser, name):
    ctx = browser.new_context(viewport={'width': 375, 'height': 780})
    ctx.route('**/*', fulfill)
    p = ctx.new_page()
    p.on('pageerror', lambda error: page_errors.append(str(error)))
    p.set_default_timeout(16000)
    before = len(calls)
    p.goto(URL)
    complete_first_launch(p, name)
    no_extra_pill(p)
    assert len(calls) == before, 'first launch or nickname sent an account request'
    return ctx, p


def free_set(page, storage_key, reps):
    before = len(doc(page, storage_key)['sets'])
    start = page.get_by_role('button',name='开始训练',exact=True)
    if start.is_visible(): start.click()
    else: page.get_by_role('button', name='选择自由加练动作', exact=True).click()
    page.get_by_role('searchbox',name='搜索动作，或输入新动作名称',exact=True).fill('哑铃弯举')
    page.locator('.movement-picker-body').get_by_role('button', name='哑铃弯举', exact=False).first.click()
    expect(page.locator('.set-equipment-row')).to_have_count(0)
    page.get_by_role('spinbutton', name='次数', exact=True).fill(str(reps))
    page.locator('.set-save').click()
    page.wait_for_function('args => JSON.parse(localStorage.getItem(args[0])).sets.length === args[1]',
                           arg=[storage_key, before + 1])
    expect(page.locator('.set-save')).to_have_count(0)
    return doc(page, storage_key)['sets'][-1]


def open_backup(page):
    page.get_by_role('button', name='设置', exact=True).click()
    page.get_by_role('button', name='备份与恢复', exact=False).click()
    expect(page.get_by_role('heading', name='备份与恢复', exact=True)).to_be_visible()
    cloud = page.get_by_role('button', name='云备份', exact=True)
    expect(cloud).to_have_attribute('aria-expanded', 'false')
    expect(page.get_by_role('button', name='立即备份', exact=True)).to_have_count(0)
    cloud.click()
    expect(cloud).to_have_attribute('aria-expanded', 'true')


def close_backup(page):
    page.get_by_role('button', name='返回', exact=True).click()
    expect(page.get_by_role('heading', name='设置', exact=True)).to_be_visible()
    page.get_by_role('dialog', name='设置').get_by_role('button', name='关闭', exact=True).click()
    expect(page.get_by_role('button', name='设置', exact=True)).to_be_visible()


def log_in(page, phone, register=False):
    count = len(calls)
    open_backup(page)
    if register:
        page.get_by_role('button', name='没有账号？创建').click()
        page.get_by_label('设置数字账号').fill(phone)
    else:
        page.get_by_label('已有账号').fill(phone)
    page.get_by_label('密码', exact=True).fill(PASSWORD)
    assert len(calls) == count, 'opening or typing backup credentials triggered a request'
    page.get_by_role('button', name='创建个人账号' if register else '登录个人账号').click()


def server_remote_change(uid):
    previous = snapshots[uid]
    change = deepcopy(previous['document'])
    change['sets'][0]['reps'] += 5
    snapshots[uid] = {'owner_id': uid, 'revision': str(int(previous['revision']) + 1), 'document': change}


try:
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=environ.get('CHROMIUM_PATH') or None,
                                     args=['--no-sandbox'])
        ca, a = new_context(browser, NAME)
        guest_set = free_set(a, DB, 9)
        guest_raw = raw(a, DB)
        origin_raw = raw(a, ORIGIN)
        assert guest_set['equipmentId'] == '' and guest_set['profileId'] == doc(a, DB)['profiles'][0]['id']
        assert a.evaluate("(prefix) => Object.keys(localStorage).every(key => !key.startsWith(prefix))",
                          'easy-pro-lite-account-v2:')
        assert not calls, 'a completely local user should send no requests'
        assert origin_raw is not None

        # Register only after deliberately opening the backup setting.
        log_in(a, '11111111111', register=True)
        expect(a.get_by_role('heading', name='确认自己的训练档案')).to_be_visible()
        adopt = a.get_by_role('button', name=f'将「{NAME}」的本机训练复制到此账号', exact=True)
        expect(adopt).to_be_visible()
        assert A in registered
        assert rpc_calls('easy_v3_lite_backup_get', A)
        assert not uploads() and raw(a, scoped(A)) is None and raw(a, DB) == guest_raw
        adopt.click()
        expect(a.get_by_role('button', name='设置', exact=True)).to_be_visible()
        wait_until(a, lambda: NAMES[A] == NAME, 'explicit adoption never updated the verified account nickname')
        owner_doc = doc(a, scoped(A))
        assert owner_doc['profiles'] == [{'id': A, 'name': NAME, 'gymMode': 'generic', 'planSetupEligible': True}]
        assert owner_doc['sets'] == [{**guest_set, 'profileId': A}]
        assert raw(a, DB) == guest_raw and raw(a, ORIGIN) is None
        assert json.loads(raw(a, FENCE)) == {'ownerId': A, 'profileId': guest_set['profileId']}
        assert not uploads() and raw(a, scoped(A, PREF)) != 'true'
        no_extra_pill(a); no_partner_mutations()
        print('PASS fresh nickname and local record, no pre-opt-in traffic, explicit adoption preserves record ID/source, name RPC', flush=True)

        # A login or adoption is not permission to upload training records.
        open_backup(a)
        expect(a.get_by_role('button', name='开启自动备份', exact=True)).to_be_visible()
        assert not uploads()
        a.get_by_role('button', name='开启自动备份', exact=True).click()
        expect(a.get_by_text('已备份 ·', exact=False)).to_be_visible()
        assert len(uploads()) == 1
        assert snapshots[A]['revision'] == '1'
        assert snapshots[A]['document']['sets'] == [{**guest_set, 'profileId': A}]
        assert raw(a, scoped(A, PREF)) == 'true' and raw(a, DB) == guest_raw
        assert doc(a, scoped(A, JOURNAL))['revision'] == '1'
        close_backup(a)
        second = free_set(a, scoped(A), 11)
        open_backup(a)
        count = len(uploads())
        a.get_by_role('button', name='立即备份', exact=True).click()
        wait_until(a, lambda: snapshots[A]['document']['sets'][-1]['id'] == second['id'],
                   'new training record was not included in verified snapshot')
        expect(a.get_by_text('已备份 ·', exact=False)).to_be_visible()
        assert len(uploads()) >= count and snapshots[A]['revision'] == '2'
        a.get_by_role('button', name='暂停自动备份（保留云端与本机）', exact=True).click()
        expect(a.get_by_role('button', name='开启自动备份', exact=True)).to_be_visible()
        assert raw(a, scoped(A, PREF)) == 'false'
        assert raw(a, DB) == guest_raw
        ca.close()
        print('PASS backup opt-in only, first and subsequent snapshots confirmed, pause retains both copies', flush=True)

        # Same authenticated account on a different browser. Existing backup is
        # explicitly previewed; the new guest archive is never mistaken for it.
        cb, b = new_context(browser, '换机本机占位')
        guest2 = raw(b, DB)
        cloud_before = deepcopy(snapshots[A])
        upload_before = len(uploads())
        log_in(b, '11111111111')
        expect(b.get_by_role('heading', name='发现你的云备份')).to_be_visible()
        assert raw(b, scoped(A)) is None and raw(b, DB) == guest2
        assert len(uploads()) == upload_before
        b.get_by_role('button', name='恢复个人云备份', exact=True).click()
        expect(b.get_by_role('button', name='设置', exact=True)).to_be_visible()
        assert doc(b, scoped(A)) == cloud_before['document']
        assert raw(b, DB) == guest2 and raw(b, scoped(A, PREF)) != 'true'
        assert doc(b, scoped(A, JOURNAL))['revision'] == cloud_before['revision']
        no_extra_pill(b)
        assert len(uploads()) == upload_before

        # A divergent remote version cannot be overwritten even with explicit
        # enable. This deliberately changes the synthetic server snapshot only.
        local_change = free_set(b, scoped(A), 13)
        b_raw = raw(b, scoped(A))
        server_remote_change(A)
        conflict_remote = deepcopy(snapshots[A])
        open_backup(b)
        b.get_by_role('button', name='开启自动备份', exact=True).click()
        expect(b.get_by_text('发现另一台设备的不同备份', exact=False)).to_be_visible()
        assert len(uploads()) == upload_before
        assert raw(b, scoped(A)) == b_raw and snapshots[A] == conflict_remote
        assert doc(b, scoped(A))['sets'][-1]['id'] == local_change['id']
        b.get_by_role('button', name='暂停自动备份（保留云端与本机）', exact=True).click()
        close_backup(b)
        print('PASS fresh same-owner explicit restore; concurrent different cloud snapshot preserved instead of overwrite', flush=True)

        # Same-device local cache continues training after a network loss.
        # Do not set Playwright context offline: it also blocks our loopback
        # HTML/JS assets; instead assert navigator offline on reload and retain
        # the external interception guard.
        b.wait_for_function('key => !!localStorage.getItem(key)', arg=CACHE)
        b.add_init_script("Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>false})")
        offline_before = len(calls)
        b.reload()
        expect(b.get_by_role('button', name='设置', exact=True)).to_be_visible()
        no_extra_pill(b)
        offline_set = free_set(b, scoped(A), 15)
        assert offline_set['profileId'] == A and raw(b, DB) == guest2
        b.get_by_role('button', name='设置', exact=True).click()
        expect(b.get_by_text('离线记录', exact=True)).to_be_visible()
        expect(b.get_by_role('button', name='训练搭子', exact=False)).to_have_count(0)
        assert len(calls) == offline_before
        cb.close()
        print('PASS same-device weak-network owner cache saves locally, no remote actions or calls', flush=True)

        # A malicious wrong-owner response must not create a private archive or
        # show an adopt/restore action. All guest records and server data remain.
        cc, c = new_context(browser, '同名也不是同账号')
        wrong_owner_for.add(B)
        guest3 = raw(c, DB)
        log_in(c, '22222222222')
        expect(c.get_by_role('heading', name='暂时无法核对个人云备份')).to_be_visible()
        expect(c.get_by_role('button', name='恢复个人云备份')).to_have_count(0)
        assert raw(c, scoped(B)) is None and raw(c, scoped(A)) is None
        assert raw(c, DB) == guest3 and snapshots[A] == conflict_remote
        assert len(uploads()) == upload_before
        cc.close()
        print('PASS wrong authenticated owner fails closed, no private archive or source changes', flush=True)

        # Cloud revision changed while a restore prompt was open. Revalidate
        # before writing even if caller had already confirmed the old preview.
        cd, d = new_context(browser, '另一次换机占位')
        guest4 = raw(d, DB)
        log_in(d, '11111111111')
        expect(d.get_by_role('heading', name='发现你的云备份')).to_be_visible()
        server_remote_change(A)
        latest = deepcopy(snapshots[A])
        d.get_by_role('button', name='恢复个人云备份', exact=True).click()
        expect(d.get_by_role('alert')).to_contain_text('云端备份刚刚变化')
        assert raw(d, scoped(A)) is None and raw(d, DB) == guest4
        assert snapshots[A] == latest and len(uploads()) == upload_before
        no_partner_mutations()
        assert not unknown, unknown
        assert not page_errors, page_errors
        cd.close()
        browser.close()
        print('PASS restore-time revision recheck and all backup lifecycle requests stay private, no partner grants', flush=True)
finally:
    server.shutdown()
