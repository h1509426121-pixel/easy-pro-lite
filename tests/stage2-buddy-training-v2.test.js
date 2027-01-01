import {it,expect} from 'vitest'
import {validLitePartnerSet,createAccountPartnerV2} from '../src/core/accountPartnerV2.js'
import {partnerRecordPayload,partnerInitialDraft} from '../src/components/PartnerRecordSheet.jsx'
import {assertBuddyTrainingSet} from '../src/core/buddyTrainingV2.js'
const owner='00000000-0000-4000-8000-000000000001',helper='00000000-0000-4000-8000-000000000002'
const day='2026-12-27', movementId='preset:bench-press', planSlotId=JSON.stringify(['scheme:'+owner,7,movementId])
const base={day,movementId,movementName:'平板杠铃卧推',equipmentId:'',mode:'total',weight:20,reps:8,perSide:false,note:''}
const marked={...base,planSlotId,planIntentVersion:1,loadContext:'standard-free-weight'}
it('extended payload never widens original whitelist or validates wrong context',()=>{
 expect(validLitePartnerSet(marked)).toBe(false)
 expect(assertBuddyTrainingSet(marked)).toEqual(marked)
 for(const patch of [{planIntentVersion:2},{planSlotId:'[]'},{loadContext:'invalid'},{equipmentId:'eq-29'},{mode:'dumbbell'},{bodyStats:[]}])
  expect(()=>assertBuddyTrainingSet({...marked,...patch})).toThrow()
 expect(partnerRecordPayload({...marked},day)).toEqual(marked)
 expect(partnerRecordPayload(base,day)).toEqual(base)
})
it('only exact recipient plan hint enters new draft; no stale previous from another plan',()=>{
 const hint={day,movementId,movementName:base.movementName,planSlotId,planIntentVersion:1}
 const older={...marked,planSlotId:JSON.stringify(['old',7,movementId]),weight:99}
 const draft=partnerInitialDraft({lastConfirmed:older},hint,day,2)
 expect(draft.planSlotId).toBe(planSlotId)
 expect(draft.planIntentVersion).toBe(1)
 expect(draft.weight).toBe('')
 // The helper's ordinary alternation shortcut supplies no recipient slot.
 expect(partnerInitialDraft({},base,day,2).planSlotId).toBeNull()
})

it('candidate SQL public movement key/name and station tables equal JS catalogue; no drifting aliases',async()=>{
 const {readFileSync}=await import('node:fs')
 const {trainingMovementOptions,trainingMovementKey,TRAINING_PRESETS,EQUIPMENT,isTrainingStation,equipmentMoves}=await import('../src/core/movements.js')
 const document={profiles:[{id:'portable',gymMode:'generic'}]}
 const choices=trainingMovementOptions([],{document})
 const sql=readFileSync(new URL('../scripts/sql/easy_stage2_buddy_training_v2.sql',import.meta.url),'utf8')
 const migration=readFileSync(new URL('../scripts/sql/easy_stage2_training_catalog_extension.sql',import.meta.url),'utf8')
 const prior=readFileSync(new URL('../scripts/sql/easy_stage2_catalog_eq35_rope_crunch.sql',import.meta.url),'utf8')
 const current=readFileSync(new URL('../scripts/sql/easy_stage2_catalog_incline_curl.sql',import.meta.url),'utf8')
 const literal=x=>"'"+x.replace(/'/g,"''")+"'"
 const names=sql.split('select case easy_stage2_private.training_key(mid) ')[1].split(' else null end')[0]
 expect(choices).toHaveLength(118)
 expect((names.match(/ when |^when /g)||[]).length).toBe(104)
 const extendedNames=migration.split('select case easy_stage2_private.training_key(mid) ')[1].split(' else null end')[0]
 expect((extendedNames.match(/ when |^when /g)||[]).length).toBe(116)
 const currentNames=current.split('select case easy_stage2_private.training_key(mid) ')[1].split(' else null end')[0]
 expect((currentNames.match(/ when |^when /g)||[]).length).toBe(118)
 const priorNames=prior.split('select case easy_stage2_private.training_key(mid) ')[1].split(' else null end')[0]
 expect(currentNames.replace(" when 'preset:dumbbell-incline-curl' then '上斜哑铃弯举'",'')).toEqual(priorNames)
 expect(priorNames.replace(" when 'preset:rope-crunch' then '绳索卷腹'",'')).toEqual(extendedNames)
 expect(TRAINING_PRESETS).toHaveLength(12)
 const legacyIds=new Set(TRAINING_PRESETS.map(p=>p.id))
 for(const row of choices){
  const expected='when '+literal(trainingMovementKey(row.id,document))+' then '+literal(row.name)
  expect(currentNames).toContain(expected)
  if(!['preset:rope-crunch','preset:dumbbell-incline-curl'].includes(row.id)){
   expect(extendedNames).toContain(expected)
   if(!legacyIds.has(row.id))expect(names).toContain(expected)
  }
 }
 for(const station of EQUIPMENT){
  const row=current.split('\n').find(line=>line.startsWith(' when '+literal(station.id)+' then easy_stage2_private.training_key(movement) in '))
  const actual=row?row.split(' in (')[1].replace(/\)$/,'').split(',').map(id=>id.slice(1,-1)).sort():[]
  const expected=isTrainingStation(station.id)?[...new Set([...equipmentMoves(station.id,document).map(id=>trainingMovementKey(id,document)),
    ...choices.filter(x=>x.id==='equipment:'+station.id).map(x=>x.id),
    ...choices.filter(x=>x.id===trainingMovementKey('equipment:'+station.id,document)).map(x=>x.id)])].sort():[]
  expect(actual,station.id).toEqual(expected)
 }
 expect(trainingMovementKey('equipment:eq-35',document)).toBe('preset:pec-deck-fly')
 expect(trainingMovementKey('preset:rope-crunch',document)).toBe('preset:rope-crunch')
 expect(trainingMovementKey('preset:cable-crunch',document)).toBe('preset:cable-crunch')
 expect(sql).toContain("when 'equipment:eq-35' then 'preset:pec-deck-fly'")
 expect(current).not.toMatch(/create or replace function easy_stage2_private\.training_key/)
 expect(prior).not.toMatch(/create or replace function easy_stage2_private\.(training_key|checked_load_context)/)
 expect(trainingMovementKey('equipment:eq-26',document)).toBe('preset:leg-press')
 for(const item of ['eq-11','eq-41','eq-12','eq-16','eq-37']){
  expect(sql).toContain('when '+literal('equipment:'+item)+' then '+literal(trainingMovementKey('equipment:'+item,document)))
 }
})
