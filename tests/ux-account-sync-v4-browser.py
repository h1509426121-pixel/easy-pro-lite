"""Integrated username account + V4 automatic sync acceptance.

Run on the built app with VITE_EASY_ACCOUNT_PARTNER_V2=true,
VITE_EASY_ACCOUNT_USERNAME_V4=true and VITE_EASY_ACCOUNT_SYNC_V4=true.
All browser network traffic except the disposable loopback static server is
intercepted; the Auth/REST fixture uses synthetic identities and credentials.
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
from ux_first_launch import legacy_document, seed_legacy


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


ROOT = Path(__file__).resolve().parents[1]
server = ThreadingHTTPServer(('127.0.0.1', 0), partial(Quiet, directory=environ.get('EASY_TEST_DIST',str(ROOT / 'dist'))))
Thread(target=server.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{server.server_port}/'
DB = 'easy-pro-store-v1'
BACKUP = DB + '.bak'
ENTRY = 'easy-pro-v4-account-entry'
GUEST = 'easy-pro-lite-v3-guest-origin-v1'
JOURNAL = 'easy-pro-v4-account-sync-journal'
SESSION = 'easy-pro-v2-account-auth-v1'
A = str(uuid.uuid4())
NAME = 'xiaowang'
EMAIL = 'test-username-a@example.invalid'
PASSWORD = 'synthetic-only-v4-test-password'
BAD_PASSWORD = 'synthetic-wrong-password'
registered = False
revision = 0
# A row has one owner; the fixture holds synthetic revisions for assertions.
# Pull pages always use the current head, matching the candidate SQL.
history = []
receipts = {}
calls = []
unknown = []
page_errors = []
headers = {'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST,GET,OPTIONS',
           'access-control-allow-headers': 'apikey,authorization,content-type'}


def scoped(logical=DB):
    return f'easy-pro-lite-account-v2:{A}:{logical}'


def raw(page, key):
    return page.evaluate('key => localStorage.getItem(key)', key)


def doc(page, key):
    data = raw(page, key)
    return json.loads(data) if data is not None else None


def row_map(head=None):
    rows = {}
    for row in history:
        if head is None or int(row['revision']) <= head:
            rows[(row['kind'], row['id'])] = row
    return rows


def cloud_sets():
    return {row['id']: row['value'] for row in row_map().values()
            if row['kind'] == 'set' and not row['deleted']}


def local_sets(page):
    local = doc(page, scoped())
    return {row['id']: row for row in (local or {}).get('sets', [])}


def count_rpc(name):
    return sum(call['path'].endswith('/' + name) for call in calls)


def fulfill(route):
    global registered, revision
    request = route.request
    if request.url.startswith(URL):
        return route.continue_()
    if request.method == 'OPTIONS':
        return route.fulfill(status=204, headers=headers, body='')
    path = urlparse(request.url).path
    body = request.post_data_json if request.method == 'POST' else {}
    token = request.headers.get('authorization', '').removeprefix('Bearer ')
    actor = token.removeprefix('test-access-') if token.startswith('test-access-') else None
    # No real secrets ever leave the app or are printed by the acceptance test.
    calls.append({'path': path, 'actor': actor, 'action': body.get('action') if isinstance(body, dict) else None})

    def out(value, status=200):
        return route.fulfill(status=status, json=value, headers=headers)

    def grant():
        return {'access_token': 'test-access-' + A, 'refresh_token': 'test-refresh-' + A,
                'expires_in': 3600, 'user': {'id': A, 'is_anonymous': False}}

    try:
        if path == '/functions/v1/easy-username-auth':
            assert body.get('username') == NAME, 'canonical username not sent'
            if body.get('action') == 'register':
                assert set(body) == {'action', 'username', 'password'} and body['password'] == PASSWORD
                if registered:
                    return out({'message': 'ACCOUNT_NAME_TAKEN'}, 409)
                registered = True
                return out({'ok': True, 'status': 200})
            assert body.get('action') == 'resolve' and set(body) == {'action', 'username'}
            return out({'ok': True, 'status': 200, 'email': EMAIL}) if registered else out({'message': 'ACCOUNT_NOT_FOUND'}, 404)
        if path == '/auth/v1/token':
            if registered and (body.get('refresh_token') == 'test-refresh-' + A
                               or (body.get('email') == EMAIL and body.get('password') == PASSWORD)):
                return out(grant())
            return out({'error_code': 'invalid_credentials'}, 400)
        if not registered or actor != A:
            unknown.append((path, 'unauthenticated'))
            return out({'message': 'SESSION_REQUIRED'}, 403)
        if path == '/auth/v1/user':
            return out({'id': A, 'is_anonymous': False})
        if path == '/auth/v1/logout':
            return out({})
        if not path.startswith('/rest/v1/rpc/'):
            unknown.append(path)
            return out({'message': 'unexpected route'}, 404)
        rpc = path.rsplit('/', 1)[-1]
        if rpc == 'easy_v2_me':
            return out({'user_id': A, 'account_name': NAME, 'display_name': NAME,
                        'role': 'member', 'legacy_profile_id': None, 'active': True,
                        'must_change_password': False, 'activation_expired': False, 'is_anonymous': False})
        if rpc == 'easy_v2_partners':
            return out([])
        if rpc in ('easy_v2_mutual_list', 'easy_v2_partner_link_list'):
            return out({'owner_id': A, 'requests': []})
        if rpc == 'easy_v2_lite_partner_pull':
            return out({'owner_id': A, 'records': [], 'server_cursor': body.get('p_after', '0')})
        if rpc == 'easy_v4_lite_sync_pull':
            assert set(body) == {'p_after', 'p_head'}
            after = int(body['p_after'])
            head = revision
            if body['p_head'] is not None and int(body['p_head']) != head:
                return out({'message': 'SYNC_HEAD_CHANGED', 'code': '40001'}, 409)
            assert 0 <= after <= head
            candidates = sorted((r for r in row_map(head).values() if int(r['revision']) > after),
                                key=lambda r: int(r['revision']))
            rows = candidates[:100]
            next_revision = int(rows[-1]['revision']) if len(candidates) > len(rows) else head
            return out({'owner_id': A, 'profile_id': A, 'revision': str(head), 'next': str(next_revision),
                        'rows': deepcopy(rows), 'legacy_backup': False})
        if rpc == 'easy_v4_lite_sync_push':
            assert set(body) == {'p_operation_id', 'p_changes'}
            operation = str(uuid.UUID(body['p_operation_id']))
            changes = body['p_changes']
            assert isinstance(changes, list) and 1 <= len(changes) <= 100
            receipt = receipts.get(operation)
            if receipt:
                assert body == receipt['body'], 'retry changed exact operation bytes'
                return out({'owner_id': A, 'profile_id': A, 'operation_id': operation,
                            'status': 'already' if receipt['status'] == 'applied' else 'conflict',
                            'rows': deepcopy(receipt['rows'])})
            current = row_map()
            seen = set()
            for change in changes:
                assert set(change) == {'kind', 'id', 'expected', 'value', 'deleted'}
                key = (change['kind'], change['id'])
                assert key not in seen
                seen.add(key)
                assert PASSWORD not in json.dumps(change), 'password leaked in training data'
                if not change['deleted']:
                    if change['kind'] == 'profile':
                        assert change['id'] == A and change['value']['id'] == A
                    elif change['kind'] in ('set', 'activity', 'sport', 'body', 'scheme'):
                        assert change['value']['profileId'] == A
            if any(change['expected'] != current.get((change['kind'], change['id']), {}).get('revision', '0')
                   for change in changes):
                receipt = {'body': deepcopy(body), 'status': 'conflict', 'rows': []}
            else:
                rows = []
                for change in changes:
                    revision += 1
                    row = {k: deepcopy(v) for k, v in change.items() if k != 'expected'}
                    row['revision'] = str(revision)
                    history.append(row)
                    rows.append(row)
                receipt = {'body': deepcopy(body), 'status': 'applied', 'rows': deepcopy(rows)}
            receipts[operation] = receipt
            return out({'owner_id': A, 'profile_id': A, 'operation_id': operation,
                        'status': receipt['status'], 'rows': receipt['rows']})
        # In particular, a V4 account cannot fall back to V3 snapshot upload,
        # legacy public rooms, or telemetry before disclosure.
        unknown.append((actor, rpc))
        return out({'message': 'unexpected RPC'}, 404)
    except Exception as error:
        unknown.append((path, type(error).__name__, str(error)))
        return out({'message': 'invalid synthetic request'}, 500)


def wait_until(page, predicate, reason, timeout_ms=45000):
    for _ in range(timeout_ms // 100):
        if predicate():
            return
        page.wait_for_timeout(100)
    raise AssertionError(f'{reason}; intercepted routes errors={unknown}')


def context_page(browser, width=375, theme='light'):
    ctx = browser.new_context(viewport={'width': width, 'height': 780}, color_scheme=theme,
                              service_workers='block', is_mobile=True, has_touch=True,
                              device_scale_factor=1)
    ctx.route('**/*', fulfill)
    p = ctx.new_page()
    p.on('pageerror', lambda exc: page_errors.append(str(exc)))
    p.set_default_timeout(20000)
    return ctx, p


def check_no_guest(page):
    assert all(raw(page, key) is None for key in (DB, BACKUP, GUEST)), 'unexpected guest write'
    assert page.evaluate('password => Object.values(localStorage).every(v=>!v.includes(password))', PASSWORD), 'raw password in storage'


def enter_credentials(page, spelling, password):
    page.get_by_label('账号名', exact=True).fill(spelling)
    page.get_by_label('密码', exact=True).fill(password)


def login(page, password=PASSWORD):
    login_link = page.get_by_role('button', name='已有账号？登录', exact=True)
    if login_link.is_visible():
        login_link.click()
    expect(page.get_by_role('heading', name='登录账号', exact=True)).to_be_visible()
    enter_credentials(page, NAME, password)
    page.get_by_role('button', name='登录', exact=True).click()


def check_account_ui(page):
    expect(page.get_by_role('button', name='设置', exact=True)).to_be_visible(timeout=30000)
    chip = page.get_by_role('button', name=f'我的账号：{NAME}', exact=True)
    expect(chip).to_be_visible()
    expect(chip).to_contain_text(NAME)
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
    check_no_guest(page)
    assert doc(page, scoped())['profiles'][0]['id'] == A
    assert doc(page, scoped(JOURNAL))['ownerId'] == A


def free_set(page, reps):
    before = len(local_sets(page))
    start = page.get_by_role('button',name='开始训练',exact=True)
    if start.is_visible():
        start.click()
    else:
        page.get_by_role('button', name='添加动作', exact=True).or_(page.get_by_role('button', name='选择自由加练动作', exact=True)).click()
    page.get_by_role('searchbox',name='搜索动作，或输入新动作名称',exact=True).fill('哑铃弯举')
    page.locator('.movement-picker-body').get_by_role('button', name='哑铃弯举', exact=False).first.click()
    expect(page.locator('.set-equipment-row')).to_have_count(0)
    page.get_by_role('spinbutton', name='次数', exact=True).fill(str(reps))
    page.get_by_role('spinbutton', name='重量', exact=True).fill('10')
    expect(page.locator('.set-save')).to_be_enabled()
    page.locator('.set-save').click()
    page.wait_for_function('args => JSON.parse(localStorage.getItem(args[0])).sets.length === args[1]',
                           arg=[scoped(), before + 1])
    expect(page.locator('.set-save')).to_have_count(0)
    result = doc(page, scoped())['sets'][-1]
    assert result['profileId'] == A and result['reps'] == reps and result['weight'] == 10
    return result


def old_pair(browser):
    ctx, p = context_page(browser, 320, 'dark')
    old = legacy_document('甲')
    old['profiles'].append({'id': 'synthetic-legacy-b', 'name': '乙'})
    old['plans'].append({**old['plans'][0], 'id': 'scheme:default:synthetic-legacy-b',
                         'profileId': 'synthetic-legacy-b'})
    old['sets'] = [{'id': 'legacy-record-a', 'createdAt': '2026-12-23T08:00:00.000Z',
                    'updatedAt': '2026-12-23T08:00:00.000Z', 'profileId': old['profiles'][0]['id'],
                    'day': '2026-12-23', 'movementId': 'preset:machine-curl', 'movementName': '器械弯举',
                    'equipmentId': 'eq-07', 'mode': 'total', 'weight': 17,
                    'reps': 8, 'perSide': False, 'note': '早期合成记录'}]
    try:
        seed_legacy(p, old)
        before_calls = len(calls)
        p.goto(URL)
        a = p.get_by_role('button', name='切换训练人，当前：甲', exact=True)
        b = p.get_by_role('button', name='切换训练人，当前：乙', exact=True)
        expect(a).to_be_visible()
        original = raw(p, DB)
        assert json.loads(original) == old
        a.click()
        expect(b).to_be_visible()
        expect(p.get_by_role('dialog')).to_have_count(0)
        b.click()
        expect(a).to_be_visible()
        assert raw(p, DB) == original and raw(p, ENTRY) is None and raw(p, SESSION) is None
        p.reload()
        expect(a).to_be_visible()
        assert raw(p, DB) == original and len(calls) == before_calls
    finally:
        ctx.close()


def main(browser):
    global registered
    ca, a = context_page(browser)
    cb = cc = None
    try:
        a.goto(URL)
        expect(a.get_by_role('heading', name='创建你的账号', exact=True)).to_be_visible()
        expect(a.get_by_label('账号名', exact=True)).to_be_visible()
        check_no_guest(a)
        assert not calls and not registered, 'auth or cloud request before account submission'
        # NFKC/lowercase canonicalization should use the same permanent identity on every device.
        enter_credentials(a, 'ＸＩＡＯＷＡＮＧ', PASSWORD)
        a.get_by_role('button', name='开始使用', exact=True).click()
        expect(a.get_by_role('heading', name='如何开始训练？', exact=True)).to_be_visible()
        assert not calls and raw(a, scoped()) is None
        a.get_by_role('button', name='自由训练', exact=True).click()
        check_account_ui(a)
        assert registered and count_rpc('easy_v4_lite_sync_push') >= 1
        assert set(row_map()) == {('profile', A), ('scheme', 'scheme:default:' + A)}, 'cloud bootstrap must be ACKed before training'
        assert row_map()[('profile', A)]['value']['name'] == NAME
        check_no_guest(a)
        first = free_set(a, 9)
        wait_until(a, lambda: cloud_sets().get(first['id']) == first, 'first record did not auto-upload')
        assert cloud_sets() == {first['id']: first}
        a.reload()
        check_account_ui(a)
        assert local_sets(a) == {first['id']: first}

        # Independent browser context, no shared cookies/LocalStorage. Password
        # login must restore the scoped cloud data without extra setup taps.
        cb, b = context_page(browser, 430, 'dark')
        before_login_revision = revision
        b.goto(URL)
        expect(b.get_by_role('heading',name='创建你的账号',exact=True)).to_be_visible()
        check_no_guest(b)
        assert raw(b, scoped()) is None
        login(b)
        check_account_ui(b)
        expect(b.get_by_role('heading', name='如何开始训练？', exact=True)).to_have_count(0)
        assert local_sets(b) == {first['id']: first}
        assert revision == before_login_revision, 'established identity must not be initialized again'
        assert sum(call['action'] == 'register' for call in calls) == 1

        # Both already-verified phones append independent records while offline.
        # Reconnect separately and jointly; eventually every stable row must be
        # present once on both devices and in the cloud, with no silent overwrite.
        ca.set_offline(True)
        cb.set_offline(True)
        a.wait_for_function('navigator.onLine === false')
        b.wait_for_function('navigator.onLine === false')
        second = free_set(a, 11)
        third = free_set(b, 13)
        assert len({first['id'], second['id'], third['id']}) == 3
        assert set(local_sets(a)) == {first['id'], second['id']}
        assert set(local_sets(b)) == {first['id'], third['id']}
        assert cloud_sets() == {first['id']: first}
        ca.set_offline(False)
        cb.set_offline(False)
        expected = {row['id']: row for row in (first, second, third)}
        wait_until(a, lambda: cloud_sets() == expected, 'concurrent offline sets failed to converge in cloud')
        wait_until(a, lambda: local_sets(a) == expected, 'first phone did not receive second phone records')
        wait_until(b, lambda: local_sets(b) == expected, 'second phone did not receive first phone records')
        check_account_ui(a)
        check_account_ui(b)

        # Wrong password must not create an unscoped guest or blank scoped data,
        # even after reloading an installation with a failed-auth lease/marker.
        cc, c = context_page(browser, 320, 'light')
        c.goto(URL)
        before_calls = count_rpc('easy_v4_lite_sync_push')
        login(c, BAD_PASSWORD)
        expect(c.get_by_role('alert')).to_be_visible()
        expect(c.get_by_label('密码', exact=True)).to_have_value('')
        check_no_guest(c)
        assert raw(c, scoped()) is None and raw(c, SESSION) is None
        c.reload()
        expect(c.get_by_role('heading', name='登录账号', exact=True)).to_be_visible()
        check_no_guest(c)
        assert raw(c, scoped()) is None and count_rpc('easy_v4_lite_sync_push') == before_calls
        assert cloud_sets() == expected, 'failed login mutated cloud'
        print('PASS V4 registration, first cloud ACK, fresh-device restore, two-device offline merge, rejected login and no guest writes', flush=True)
    finally:
        for ctx in (cc, cb, ca):
            if ctx is not None:
                ctx.close()

    old_pair(browser)
    assert not unknown, unknown
    assert not page_errors, page_errors
    print('PASS legacy synthetic pair exact bytes, one-tap switch, reload and zero account API calls', flush=True)


if __name__ == '__main__':
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=environ.get('CHROMIUM_PATH') or None,
                                         args=['--no-sandbox', '--disable-dev-shm-usage'])
            try:
                main(browser)
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()
