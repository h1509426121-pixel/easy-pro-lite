"""Drive the actual shared choice sheet while keeping persisted-value assertions."""
import re
from playwright.sync_api import expect
MEALS={'standard':'标准早餐','light_carb':'轻量碳水','skipped':'没吃','balanced':'均衡','high_carb_low_protein':'碳水多・蛋白少','heavy_oil_sodium':'油盐较多','chicken':'鸡肉','beef':'牛肉','shrimp':'虾','fish_tofu':'鱼和豆腐','eat_out':'外食','':'未记录'}
def meal(sheet,label):
 return sheet.get_by_role('button',name=re.compile('^'+re.escape(label)+'，'))
def pick_meal(sheet,label,value):
 meal(sheet,label).click()
 picker=sheet.page.get_by_role('dialog',name=label,exact=True)
 expect(picker).to_be_visible()
 picker.get_by_role('button',name=MEALS[value],exact=True).click()
 expect(picker).to_have_count(0)
 expect(meal(sheet,label)).to_have_attribute('data-choice-value',value)
