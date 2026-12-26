import { filterEquipment } from '../src/core/equipment.js'
import { buildPlanPrompt } from '../src/core/planExchange.js'
import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MOVEMENT_FAMILIES, ADDITIONAL_MOVEMENTS, compactPreviewLimit, enabledArchiveIds, isMovementVariant, visibleMovementChoice, previewFamilies, exactMovementForEquipment, movementFamilies, physicalEquipmentChoices } from '../src/core/movementPresentation.js'
import { EQUIPMENT, PRESET_BY_ID, equipmentMoves, movementOptions, movementName, canonicalMovementId, defaultMode, isTimed, isDistance, isPerSide } from '../src/core/movements.js'
import { movementPickerOptions, markPlannedItems, recentMovementItems } from '../src/components/movementPicker.js'
import PickerSheet, { createCandidate } from '../src/components/PickerSheet.jsx'

const item = id => ({ value: id, label: movementName(id) })
const flatten = groups => groups.flatMap(group => group.entries.map(entry => entry.value))
const ids = slugs => slugs.map(slug => 'preset:' + slug)
const noop = () => {}

describe('统一动作展示层（不改变记录身份）', () => {
  it('分类定义仅引用有效预设、无重复成员且不改原始动作身份', () => {
    const members = MOVEMENT_FAMILIES.flat()
    expect(new Set(members).size).toBe(members.length)
    for (const id of [...members, ...ADDITIONAL_MOVEMENTS]) {
      expect(PRESET_BY_ID[id]).toBeDefined()
      expect(canonicalMovementId(id)).toBe(id)
    }
  })
  it('50 台器械的每一个原始选择都可到达，未支持的动作不会被加入', () => {
    for (const equipment of EQUIPMENT) {
      const moves = equipmentMoves(equipment.id)
      const groups = movementFamilies(moves.map(item))
      expect(flatten(groups).sort()).toEqual([...moves].sort())
      expect(groups.every(group => group.entries.includes(group.primary) && group.variants.length === group.entries.length - 1)).toBe(true)
    }
    expect(EQUIPMENT).toHaveLength(50)
  })
  it('多功能器械默认只合并相关变式，区分上斜、平板、侧肩和后肩等动作', () => {
    for (const [equipmentId, common, other] of [['eq-03d', 12, 8], ['eq-20', 10, 6], ['eq-31', 12, 2], ['eq-33c', 5, 0], ['eq-30a', 7, 0], ['eq-30b', 7, 0]]) {
      const groups = movementFamilies(equipmentMoves(equipmentId).map(item))
      expect(groups.filter(g => !g.additional)).toHaveLength(common)
      expect(groups.filter(g => g.additional)).toHaveLength(other)
    }
  })
  it('搜索/计划/最近使用的具体变式保留真实 ID 而非默认动作', () => {
    const inputs = ids(['hanging-leg-raise','hanging-knee-raise','hanging-straight','hang']).map(item)
    const selected = movementFamilies(inputs, { preferred: 'preset:hanging-straight' })
    expect(selected[0].primary.value).toBe('preset:hanging-straight')
    expect(flatten(selected).sort()).toEqual(inputs.map(i => i.value).sort())
    expect(movementFamilies(inputs, { searching: true })).toHaveLength(4)
    const recent = recentMovementItems(inputs, [
      { id:'1', profileId:'yu', day:'2026-12-18', movementId:'preset:hanging-knee-raise' },
      { id:'2', profileId:'he', day:'2026-12-18', movementId:'preset:hang' },
    ], 'he', '2026-12-20')
    expect(movementFamilies(recent)[0].primary.value).toBe('preset:hang')
    expect(movementFamilies(recent)[0].additional).toBe(false)
    const planned = markPlannedItems(inputs, [{ id:'preset:hanging-leg-raise' }])
    expect(planned.filter(i => i.disabled).map(i => i.value)).toEqual(['preset:hanging-leg-raise'])
    expect(movementFamilies(planned)[0].variants.every(i => !i.disabled)).toBe(true)
  })
  it('额外动作在未展开时可固定已选项，展开后可保留它的原位置', () => {
    const rows = ids(['hang','pull-up']).map(item)
    expect(movementFamilies(rows, { preferred:'preset:hang' })[0].additional).toBe(false)
    expect(movementFamilies(rows, { preferred:'preset:hang', revealPreferred:false })[0].additional).toBe(true)
  })
  it('具体动作的计重、计时、单侧、距离仍各自保留', () => {
    expect(defaultMode('preset:hanging-straight')).toBe('body')
    expect(isTimed('preset:hang')).toBe(true)
    expect(isTimed('preset:hanging-leg-raise')).toBe(false)
    expect(isDistance('preset:suitcase-carry')).toBe(true)
    expect(isPerSide('preset:one-cable-row')).toBe(true)
  })
  it('综合训练器的四个训练站覆盖全部实际动作，精确搜索直接选中真实动作', () => {
    const children = physicalEquipmentChoices(filterEquipment({query:'综合训练器', bodyFilter:true, trainingOnly:true}))
    expect(children.map(e=>e.id).sort()).toEqual(['eq-03a-1','eq-03a-2','eq-03b','eq-03d'])
    expect([...new Set(children.flatMap(c => equipmentMoves(c.id)))].sort()).toEqual(equipmentMoves('eq-03').sort())
    expect(exactMovementForEquipment('eq-03d','悬垂直腿举腿')).toBe('preset:hanging-straight')
    expect(exactMovementForEquipment('eq-20','悬垂举腿')).toBe('')
    expect(exactMovementForEquipment('eq-03d','绳索')).toBe('')
    const all = [EQUIPMENT.find(e => e.id === 'eq-03'), ...children]
    expect(physicalEquipmentChoices(all)).toEqual(children)
  })
  it('替换候选在同一物理器械内分组，绝不跨器械吞掉候选', () => {
    const rows = ['eq-03d','eq-20'].flatMap(equipmentId => ids(['cable-fly','low-fly']).map(id => ({ value: equipmentId + ':' + id, equipmentId, movementId:id })))
    expect(movementFamilies(rows, { scopedKey: row => row.equipmentId })).toHaveLength(2)
    expect(flatten(movementFamilies(rows,{scopedKey:row=>row.equipmentId})).sort()).toEqual(rows.map(r=>r.value).sort())
  })
  it('自由加练和周计划的全量搜索、同名判断、所有自定义动作都保留', () => {
    const { items, filters } = movementPickerOptions(movementOptions([{ id:'custom:example', name:'个人动作' }]))
    expect(flatten(movementFamilies(items)).sort()).toEqual(items.map(i=>i.value).sort())
    expect(createCandidate('悬垂直腿举腿', items)).toBe('')
    expect(createCandidate('个人动作', items)).toBe('')
    const html = renderToStaticMarkup(createElement(PickerSheet, { title:'添加动作', movementList:true, options:items, filters, onPick:noop, onClose:noop }))
    expect(html).toContain('飞鸟夹胸的动作变式')
    expect(html).not.toContain('其他动作')
    expect(html).not.toContain('<span class="list-title">静态悬垂</span>')
    expect(html).toContain('<span class="list-title">哑铃锤式弯举</span>')
    expect(html).toContain('<span class="list-title">哑铃弯举</span>')
    expect(html).not.toContain('<span class="list-title">悬垂直腿举腿</span>')
    expect(html).toContain('<span class="list-title">个人动作</span>')
  })
})

describe('精简目录与自适应首屏回归', () => {
  it('97 个原始内置动作均存在，11 个变式和 14 个归档项不占 72 个首层入口', () => {
    const options = movementOptions()
    expect(options).toHaveLength(97)
    expect(options.filter(o => isMovementVariant(o.id))).toHaveLength(11)
    expect(ADDITIONAL_MOVEMENTS.size).toBe(14)
    const visible = options.map(o => ({ value:o.id,label:o.name })).filter(o => visibleMovementChoice(o))
    expect(movementFamilies(visible).filter(g => !g.additional)).toHaveLength(72)
  })
  it('低频归档动作只在精确搜索或已启用时出现，不允许同名新建', () => {
    const archived = { value:'preset:hang', label:'静态悬垂', aliases:['悬垂静止'] }
    expect(visibleMovementChoice(archived)).toBe(false)
    expect(visibleMovementChoice(archived,'悬垂')).toBe(false)
    expect(visibleMovementChoice(archived,'静态悬垂')).toBe(true)
    expect(visibleMovementChoice(archived,'悬垂静止')).toBe(true)
    expect(createCandidate('静态悬垂',[archived])).toBe('')
    expect(visibleMovementChoice(archived,'',new Set(['preset:hang']))).toBe(true)
    expect(visibleMovementChoice(archived,'',undefined,'preset:hang')).toBe(true)
  })
  it('重新使用后的归档项只属于自己，旧方案动作也保持可选', () => {
    const d={sets:[{profileId:'he',movementId:'preset:hang'},{profileId:'yu',movementId:'preset:kickback'}],
      plans:[{profileId:'he',days:{1:{moves:[{id:'preset:dead-bug'}]}}}]}
    expect([...enabledArchiveIds(d,'he')].sort()).toEqual(['preset:dead-bug','preset:hang'])
    expect([...enabledArchiveIds(d,'yu')]).toEqual(['preset:kickback'])
    const groups=movementFamilies([item('preset:hang'),item('preset:kickback')],{enabled:enabledArchiveIds(d,'he')})
    expect(groups.filter(g=>!g.additional).map(g=>g.primary.value)).toEqual(['preset:hang'])
  })
  it('紧凑首屏按可用高适配成完整一行或两行，选中较后的动作也必须可见', () => {
    const groups=movementFamilies(equipmentMoves('eq-03d').map(item)).filter(g=>!g.additional)
    expect(compactPreviewLimit(480)).toBe(4)
    expect(compactPreviewLimit(285)).toBe(2)
    expect(compactPreviewLimit(350,true)).toBe(2)
    expect(previewFamilies(groups,groups.at(-1).key,4).map(g=>g.key)).toEqual([...groups.slice(0,3),groups.at(-1)].map(g=>g.key))
    expect(previewFamilies(groups,groups.at(-1).key,2).map(g=>g.key)).toEqual([groups[0].key,groups.at(-1).key])
  })
  it('旧农夫行走计划无需改写，原编号解析为距离且显示原名', () => {
    const id='custom:fcbc77a5-b618-4b25-9ace-e3378a5c0b6c'
    expect(canonicalMovementId(id)).toBe('preset:farmers-walk')
    expect(movementName(id,[])).toBe('农夫行走')
    expect(defaultMode(id)).toBe('dumbbell')
    expect(isDistance(id)).toBe(true)
    expect(movementOptions([{id,name:'农夫行走'}]).filter(o=>o.name==='农夫行走')).toHaveLength(1)
  })
})

it('AI 导出只推荐常用动作与个人使用过的归档或变式，导入仍能匹配全部原始动作', () => {
  const scheme = {profileId:'he',days:{}}
  const document = {sets:[{profileId:'he',movementId:'preset:chin-up'},{profileId:'yu',movementId:'preset:hang'}],movements:[],plans:[]}
  const names = buildPlanPrompt({document,scheme}).split('可用动作清单：\n')[1].split('、')
  expect(names).toContain('反握引体向上')
  expect(names).toContain('哑铃弯举')
  expect(names).not.toContain('静态悬垂')
  expect(names).not.toContain('悬垂直腿举腿')
})
