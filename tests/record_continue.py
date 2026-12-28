"""Continue a visible group through the sole + entry and explicit save."""
from playwright.sync_api import expect
def continue_group(p,name,*,tap=False):
    old=p.get_by_role('button',name=name+'，再记一组与刚才相同',exact=True)
    expect(old).to_have_count(0)
    plus=p.get_by_role('button',name=name+'，记一组',exact=True)
    (plus.tap if tap else plus.click)()
    form=p.locator('.record-set-sheet')
    expect(form).to_be_visible()
    save=form.locator('.set-save')
    expect(save).to_be_enabled()
    (save.tap if tap else save.click)()
