import {describe,it,expect,vi} from 'vitest'
import {createSetExperience, screenUsageMetric} from '../src/core/experienceFlow.js'

describe('non-invasive set experience counter',()=>{
  it('counts one open, button actions, one successful save and bounded elapsed seconds',()=>{
    const record=vi.fn();let time=0;const f=createSetExperience({record,now:()=>time})
    f.open();f.open();f.click();f.click();time=4100;f.failed();f.finish(true);f.finish(false)
    expect(record.mock.calls).toEqual([['set_open',1],['set_save_fail',1],['set_save_ok',1],['set_clicks',2],['set_seconds',4],['set_timed_ok',1]])
  })
  it('cancel does not count as failure or completed time',()=>{const record=vi.fn();const f=createSetExperience({record,now:()=>10});f.open();f.click();f.finish(false);expect(record.mock.calls).toEqual([['set_open',1],['set_save_cancel',1]])})
  it('cannot interfere with training even when statistics fail',()=>{const f=createSetExperience({record:()=>{throw Error('quota')},now:()=>{throw Error('clock')}});expect(()=>{f.open();f.failed();f.click();f.finish(true)}).not.toThrow()})
  it('screen names are fixed categories, no private identifiers',()=>{expect([0,1,2,3,999].map(screenUsageMetric)).toEqual(['map_open','training_open','plan_open','data_open',null])})
})
