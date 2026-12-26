import { describe, expect, it } from 'vitest'
import { gymModeFor, gymModePatchFor } from '../src/core/equipment.js'
import { PRESETS, PRESET_BY_ID, equipmentMoves, canonicalMovementId, defaultMode, movementName, isPerSide, bindDocumentLegacyMovements, movementOptions } from '../src/core/movements.js'
import { movementPickerOptions } from '../src/components/movementPicker.js'
import { filterPickerOptions } from '../src/components/PickerSheet.jsx'

const he = { id:'he', name:'何' }
const yu = { id:'yu', name:'玉' }
const a = { id:'friend-a', name:'朋友甲', gymMode:'generic' }
const b = { id:'friend-b', name:'朋友乙', gymMode:'generic' }

describe('通用用户地图选择仅属于本机当前档案', () => {
  it('现有何玉地图默认不变；旧的无归属地图选择不能覆盖明确通用档案', () => {
    expect(gymModeFor({}, he)).toBe('mapped')
    expect(gymModeFor({}, yu)).toBe('mapped')
    expect(gymModeFor({gymMode:'mapped'}, a)).toBe('generic')
    expect(gymModeFor({gymMode:'mapped'}, b)).toBe('generic')
  })
  it('地图可启用和关闭，不会改变别人的偏好或训练档案', () => {
    const before = { theme:'system', gymMode:'mapped', gymModeByProfile:{ [b.id]:'generic' } }
    const enabled = {...before, ...gymModePatchFor(before, a, 'mapped')}
    expect(enabled.gymModeByProfile).toEqual({ [a.id]:'mapped', [b.id]:'generic' })
    expect(gymModeFor(enabled,a)).toBe('mapped')
    expect(gymModeFor(enabled,b)).toBe('generic')
    expect(gymModeFor(enabled,he)).toBe('mapped')
    expect(before.gymModeByProfile).toEqual({ [b.id]:'generic' })
    const disabled = {...enabled, ...gymModePatchFor(enabled,a,'generic')}
    expect(gymModeFor(disabled,a)).toBe('generic')
    expect(gymModeFor(disabled,yu)).toBe('mapped')
    expect(a.gymMode).toBe('generic')
  })
  it('无效设置不能遮住档案的安全默认模式', () => {
    expect(gymModeFor({gymModeByProfile:{ [a.id]:'other' }},a)).toBe('generic')
    expect(gymModeFor({gymModeByProfile:['mapped']},a)).toBe('generic')
  })
})

describe('通用动作目录的可发现性', () => {
  const generic = {gymMode:'generic'}
  const options = movementPickerOptions(movementOptions([],generic),generic).items
  const legacy = movementPickerOptions(movementOptions()).items
  const find = (rows, query='', filter='') => filterPickerOptions(rows,{query,filter,movementList:true}).map(row=>row.value)
  it('未筛选时保持紧凑；部位筛选或模糊搜索可发现额外核心动作', () => {
    expect(find(options)).not.toContain('preset:dead-bug')
    expect(find(options,'死虫')).toContain('preset:dead-bug')
    expect(find(options,'腹')).toContain('preset:dead-bug')
    expect(find(options,'','腹部')).toContain('preset:dead-bug')
    expect(find(options,'悬垂')).toContain('preset:hang')
    expect(find(legacy,'悬垂')).not.toContain('preset:hang')
  })
  it('通用搜索可按常见器械类型检索，不依赖旧场馆位置或物理编号', () => {
    expect(find(options,'龙门架')).toEqual(expect.arrayContaining(['preset:cable-fly','preset:face-pull','preset:cable-lateral-raise']))
    expect(find(options,'地图左上')).toEqual([])
    expect(find(options,'eq-03d')).toEqual([])
  })
  it('普通商用健身房常用而旧场馆目录缺失的动作有独立通用预设和正确计重', () => {
    const expected = {
      'barbell-squat':['杠铃深蹲','total'],
      'barbell-incline-press':['上斜杠铃卧推','total'],
      'barbell-hip-thrust':['杠铃臀推','total'],
      'barbell-romanian-deadlift':['杠铃罗马尼亚硬拉','total'],
      'machine-hip-thrust':['器械臀桥','total'],
      'hack-squat':['哈克深蹲','total'],
      'lying-leg-curl':['俯卧腿弯举','total'],
      'machine-calf-raise':['器械提踵','total'],
      'machine-shoulder-press':['器械推肩','total'],
      'dumbbell-fly':['哑铃飞鸟','dumbbell'],
      'dumbbell-bulgarian-split-squat':['哑铃保加利亚分腿蹲','dumbbell'],
      'dips':['双杠臂屈伸','body'],
    }
    for (const [slug,[name,mode]] of Object.entries(expected)) {
      const id = 'preset:'+slug
      expect(find(options,name),name).toContain(id)
      expect(legacy.some(p=>p.value===id),name).toBe(false)
      expect(PRESET_BY_ID[id]?.name).toBe(name)
      expect(movementName(id)).toBe(name)
      expect(defaultMode(id)).toBe(mode)
      expect(canonicalMovementId(id)).toBe(id)
    }
    expect(isPerSide('preset:dumbbell-bulgarian-split-squat')).toBe(true)
    expect(PRESETS).toHaveLength(85)
    expect(equipmentMoves('eq-16')).not.toContain('preset:machine-hip-thrust')
    expect(canonicalMovementId('equipment:eq-16')).toBe('equipment:eq-16')
  })
  it('已有同名自定义动作不会被新内置动作吞并且可区分', () => {
    const custom = {id:'custom:prior-squat',name:'杠铃深蹲'}
    const rows = movementPickerOptions(movementOptions([custom],generic),generic).items
    expect(find(rows,'杠铃深蹲')).toEqual(expect.arrayContaining([custom.id,'preset:barbell-squat']))
    expect(rows.find(row=>row.value===custom.id).sub).toBe('自定义动作')
    expect(rows.find(row=>row.value==='preset:barbell-squat').sub).toBeUndefined()
  })
  it('导入的残缺动作不导致目录崩溃，也不提供不明 ID 供记组', () => {
    const rows = movementPickerOptions([{name:'欠缺编号'}, {id:'',name:'无编号'}, {id:'custom:ok', name:'自己动作'}],generic).items
    expect(rows.map(row=>row.value)).toEqual(['custom:ok'])
  })
  it('未知部位的自定义动作仍能搜索；分类不靠任意文本猜测', () => {
    const result = movementPickerOptions(movementOptions([{id:'custom:example',name:'自己的练法'}],generic),generic)
    expect(find(result.items,'自己的练法')).toEqual(['custom:example'])
    expect(result.items.find(i=>i.value==='custom:example').category).toBe('')
  })
})

describe('新用户自定义动作身份与旧档案兼容', () => {
  it('仅旧映射档案保留已存在的按名称兼容，不把独立/混合通用档案的同名动作合并', () => {
    const custom = {id:'custom:operator-same-name',name:'悬垂举腿'}
    try {
      bindDocumentLegacyMovements({profiles:[he,yu],movements:[custom]})
      expect(canonicalMovementId(custom.id)).toBe('preset:hanging-leg-raise')
      bindDocumentLegacyMovements({profiles:[a],movements:[custom]})
      expect(canonicalMovementId(custom.id)).toBe(custom.id)
      expect(movementOptions([custom], {gymMode:'generic'}).some(m=>m.id===custom.id)).toBe(true)
      bindDocumentLegacyMovements({profiles:[he,a],movements:[custom]})
      expect(canonicalMovementId(custom.id)).toBe(custom.id)
      // 既有核实 ID 的历史别名仍然有效。
      expect(canonicalMovementId('custom:fcbc77a5-b618-4b25-9ace-e3378a5c0b6c')).toBe('preset:farmers-walk')
    } finally {
      bindDocumentLegacyMovements({profiles:[],movements:[]})
    }
  })
})
