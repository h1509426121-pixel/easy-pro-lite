import { describe, expect, it } from 'vitest'
import { createPickerAction, filterPickerOptions } from '../src/components/PickerSheet.jsx'
import { movementPickerOptions } from '../src/components/movementPicker.js'
import { movementOptions } from '../src/core/movements.js'

const generic = {gymMode:'generic'}
const options = movementPickerOptions(movementOptions([],generic),generic).items
const action = (query, filter='') => createPickerAction(query, options, {movementList:true, filter})
describe('first-use movement search', () => {
  it('makes existing partial matches the primary choice, never presents creation as the primary action', () => {
    expect(action('哑铃卧推')).toEqual({name:'哑铃卧推', kind:'secondary'})
  })
  it('does not invite creation when other categories contain matches', () => {
    expect(action('哑铃卧推','腿部')).toEqual({name:'',kind:'show-all'})
  })
  it('offers a clear creation path only when no matching action exists', () => {
    expect(action('弹力带特殊划船练法')).toEqual({name:'弹力带特殊划船练法',kind:'primary'})
    expect(action('杠铃卧推')).toEqual({name:'',kind:'none'})
    expect(action('')).toEqual({name:'',kind:'none'})
  })
  it('adds common gym search terms without changing movement IDs or automatically picking ambiguous names', () => {
    for (const [query,id] of [['夹胸机','preset:pec-deck-fly'],['蹬腿机','preset:leg-press'],['下拉机','preset:lat-pulldown'],['坐姿划船','preset:seated-cable-row']]) {
      expect(filterPickerOptions(options,{query,movementList:true}).map(row=>row.value)).toContain(id)
    }
  })
  it('retains old picker creation behavior and does not create against exact names/aliases', () => {
    const old = [{value:'old',label:'平板杠铃卧推',aliases:['杠铃卧推']}]
    expect(createPickerAction('卧推',old,{movementList:true})).toEqual({name:'卧推',kind:'primary'})
    expect(createPickerAction('杠铃卧推',old,{movementList:true})).toEqual({name:'',kind:'none'})
  })
})
