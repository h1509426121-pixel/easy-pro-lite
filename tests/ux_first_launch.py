"""Test-only fixtures for the first-run boundary. All callers block live network."""
import json
from copy import deepcopy
from playwright.sync_api import expect

DB_KEY = 'easy-pro-store-v1'
# Frozen synthetic 1.0.49 legacy document, not generated using the new onboarding
# code. The absent marker and mapped equipment plan emulate an installed v1.0.49.
LEGACY_DOCUMENT = json.loads(r'''{"_schemaVersion":1,"profiles":[{"id":"synthetic-legacy-profile","name":"我"}],"movements":[],"sets":[],"activities":[],"sports":[],"bodyStats":[],"plans":[{"id":"scheme:default:synthetic-legacy-profile","entryType":"planScheme","profileId":"synthetic-legacy-profile","name":"通用周计划","days":{"1":{"title":"下肢A：臀腿＋核心","category":"腿","note":"","moves":[{"id":"preset:leg-press","name":"倒蹬","target":"3 组 × 10–12 次","group":"shared"},{"id":"preset:seated-leg-curl","name":"坐姿腿弯举","target":"3 组 × 10–15 次","group":"shared"},{"id":"equipment:eq-16","name":"器械臀桥","target":"3 组 × 10–15 次","group":"shared"},{"id":"preset:crunch","name":"卷腹","target":"3 组 × 10–15 次","group":"shared"}],"isFreeDay":false},"2":{"title":"上肢A：胸部＋背部","category":"胸","note":"","moves":[{"id":"preset:bench-press","name":"平板杠铃卧推","target":"3 组 × 8–12 次","group":"shared","altId":"preset:machine-chest-press","altName":"坐姿器械推胸"},{"id":"preset:lat-pulldown","name":"高位下拉","target":"3 组 × 10–12 次","group":"shared"},{"id":"preset:chest-supported-row","name":"胸托划船","target":"3 组 × 10–12 次","group":"shared"}],"isFreeDay":false},"3":{"title":"自由安排","category":"休息","note":"","moves":[],"isFreeDay":true},"4":{"title":"下肢B：臀腿后链＋核心","category":"腿","note":"","moves":[{"id":"preset:leg-press","name":"倒蹬","target":"3 组 × 10–12 次","group":"shared"},{"id":"preset:seated-leg-curl","name":"坐姿腿弯举","target":"3 组 × 10–15 次","group":"shared"},{"id":"equipment:eq-16","name":"器械臀桥","target":"3 组 × 10–15 次","group":"shared"},{"id":"preset:crunch","name":"卷腹","target":"3 组 × 10–15 次","group":"shared"}],"isFreeDay":false},"5":{"title":"上肢B：胸背＋肩部＋手臂","category":"肩","note":"","moves":[{"id":"preset:bench-press","name":"平板杠铃卧推","target":"3 组 × 8–12 次","group":"shared","altId":"preset:machine-chest-press","altName":"坐姿器械推胸"},{"id":"preset:seated-cable-row","name":"坐姿绳索划船","target":"3 组 × 10–12 次","group":"shared"},{"id":"preset:cable-lateral-raise","name":"绳索侧平举","target":"3 组 × 12–15 次","group":"shared"},{"id":"preset:machine-reverse-fly","name":"反向飞鸟","target":"3 组 × 12–15 次","group":"shared"}],"isFreeDay":false},"6":{"title":"自由安排","category":"休息","note":"","moves":[],"isFreeDay":true},"7":{"title":"自由安排","category":"休息","note":"","moves":[],"isFreeDay":true}},"source":"balanced","active":true,"updatedAt":"2026-12-01T00:00:00.000Z"}],"correctionBackups":[],"_tombstones":{}}''')


def complete_first_launch(page, name='合成用户'):
    expect(page.get_by_role('heading', name='怎么称呼你？')).to_be_visible()
    page.get_by_label('昵称', exact=True).fill(name)
    page.get_by_role('button', name='开始使用', exact=True).click()
    page.get_by_role('button', name='暂时跳过', exact=True).click()
    expect(page.get_by_role('button', name='设置', exact=True)).to_be_visible()


def legacy_document(name='我'):
    doc = deepcopy(LEGACY_DOCUMENT)
    doc['profiles'][0]['name'] = name
    return doc


def seed_legacy(page, document=None):
    """Establish *before* app boot an actual old-version doc, without a v3 marker."""
    raw = json.dumps(document or legacy_document(), ensure_ascii=False, separators=(',', ':'))
    page.add_init_script("""(() => {
      if (!['127.0.0.1','localhost'].includes(location.hostname)) return;
      if (sessionStorage.getItem('__fixtureLegacySeeded')) return;
      sessionStorage.setItem('__fixtureLegacySeeded', 'yes');
      if (localStorage.getItem('easy-pro-store-v1') === null && localStorage.getItem('easy-pro-store-v1.bak') === null)
        localStorage.setItem('easy-pro-store-v1', %s);
    })()""" % json.dumps(raw, ensure_ascii=False))


def finish_mapped_fixture(page):
    """Complete a deliberately new installation, then explicitly enable old map.

    Use only where the test's fixture requires physical map interaction; new
    friend acceptance must not call this helper.
    """
    complete_first_launch(page)
    page.get_by_role('button', name='地图', exact=True).click()
    page.get_by_role('button', name='启用这份地图', exact=True).click()
    expect(page.get_by_role('searchbox', name='搜索器械')).to_be_visible()
    page.get_by_role('button', name='训练', exact=True).click()
