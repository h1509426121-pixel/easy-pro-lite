"""Data page never scans or renders initially; updates without stale data after training."""
import runpy, unittest
from pathlib import Path
from playwright.sync_api import expect
from ux_first_launch import complete_first_launch
fixture=runpy.run_path(str(Path(__file__).with_name('fix-shell-ui.test.py')))
class DataDeferred(unittest.TestCase):
    setUpClass=classmethod(fixture['TestShell'].setUpClass.__func__)
    tearDownClass=classmethod(fixture['TestShell'].tearDownClass.__func__)
    setUp=fixture['TestShell'].setUp
    tearDown=fixture['TestShell'].tearDown
    def test_data_warms_lazily_and_refreshes_after_training(self):
        p=self.page
        p.set_viewport_size({'width':375,'height':667})
        p.goto(self.url)
        complete_first_launch(p)
        expect(p.locator('.data-page')).to_have_count(0)
        p.get_by_role('button',name='数据',exact=True).click()
        expect(p.locator('.data-summary-card[aria-label="累计训练"] .data-summary-meta')).to_contain_text('0 组')
        p.get_by_role('button',name='训练',exact=True).click()
        p.get_by_role('button',name='添加动作',exact=True).or_(p.get_by_role('button',name='选择自由加练动作',exact=True)).click()
        p.get_by_role('searchbox',name='搜索动作，或输入新动作名称',exact=True).fill('平板杠铃卧推')
        p.get_by_role('button',name='平板杠铃卧推',exact=False).first.click()
        p.get_by_role('spinbutton',name='重量',exact=True).fill('20')
        p.get_by_role('spinbutton',name='次数').fill('9')
        p.locator('.set-save').click()
        expect(p.locator('.data-summary-card[aria-label="累计训练"] .data-summary-meta')).to_contain_text('0 组')
        p.get_by_role('button',name='数据',exact=True).click()
        expect(p.locator('.data-summary-card[aria-label="累计训练"] .data-summary-meta')).to_contain_text('1 组')
        p.get_by_role('button',name='地图',exact=True).click()
        expect(p.locator('.data-page')).to_have_count(1)
if __name__=='__main__':unittest.main()
