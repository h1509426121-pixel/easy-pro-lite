import { it, expect } from 'vitest'
import { openSession } from '../src/state/session.js'
import { BACKUP_KEY, CORRUPT_KEY, STORE_KEY, preserveRecoveryRaw } from '../src/core/store.js'
import * as persistence from '../src/core/store.js'
import { newDeviceDocument } from '../src/core/schema.js'

const health = newDeviceDocument()
const healthy = JSON.stringify(health)
const one = '{truncated main\n'
const two = '\ufeff{truncated backup \n'
const three = '{truncated third\r\n'
const firstPair = JSON.stringify({ format: 'easy-pro-recovery-raw-v1', originals: {
  [STORE_KEY]: one, [BACKUP_KEY]: two
} })
function memory(initial = {}) {
  const data = new Map(Object.entries(initial))
  const blocked = new Set()
  return {
    getItem: k => data.get(k) ?? null,
    setItem(k, v) { if (blocked.has(k)) throw Error('quota'); data.set(k,v) },
    removeItem: k => data.delete(k), blocked,
  }
}

it('subsequent accidents cannot overwrite earlier quarantined bytes', () => {
  const s = memory({[STORE_KEY]: one, [BACKUP_KEY]: two})
  openSession(s)
  expect(s.getItem(CORRUPT_KEY)).toBe(firstPair)
  s.setItem(STORE_KEY, three)
  openSession(s)
  expect(s.getItem(CORRUPT_KEY)).toBe(firstPair)
  expect(s.getItem(CORRUPT_KEY+'.1')).toBe(three)
  openSession(s)
  expect(s.getItem(CORRUPT_KEY)).toBe(firstPair)
  expect(s.getItem(CORRUPT_KEY+'.1')).toBe(three)
})

it('starting with an intact main must not overwrite an invalid distinct backup without retaining it', () => {
  const s = memory({[STORE_KEY]:healthy,[BACKUP_KEY]:two})
  const result = openSession(s)
  expect(result.document).toEqual(health)
  expect(s.getItem(CORRUPT_KEY)).toBe(two)
  expect(s.getItem(BACKUP_KEY)).toBe(healthy)
  expect(result.warning).toContain('快照')
})

it('when two partial legacy documents disagree, keep the non-selected original before rolling the snapshot', () => {
  const current = JSON.stringify({profiles:health.profiles, sets:[{id:'live',profileId:health.profiles[0].id}]})
  const backup = JSON.stringify({profiles:health.profiles, sets:[{id:'different',profileId:health.profiles[0].id}]})
  const s = memory({[STORE_KEY]:current,[BACKUP_KEY]:backup})
  expect(openSession(s).document.sets[0].id).toBe('live')
  expect(s.getItem(CORRUPT_KEY)).toBe(backup)
})

it('if new quarantine slot cannot be persisted, keep earlier quarantine and both main/snapshot unchanged; recovery after capacity freed succeeds', () => {
  const s=memory({[STORE_KEY]:healthy,[BACKUP_KEY]:three,[CORRUPT_KEY]:firstPair})
  s.blocked.add(CORRUPT_KEY+'.1')
  const locked = openSession(s)
  expect(locked.recoveryRaw).toBe(three)
  expect(s.getItem(CORRUPT_KEY)).toBe(firstPair)
  expect(s.getItem(STORE_KEY)).toBe(healthy)
  expect(s.getItem(BACKUP_KEY)).toBe(three)
  s.blocked.clear()
  expect(openSession(s).recoveryRaw).toBeUndefined()
  expect(s.getItem(CORRUPT_KEY)).toBe(firstPair)
  expect(s.getItem(CORRUPT_KEY+'.1')).toBe(three)
  expect(s.getItem(BACKUP_KEY)).toBe(healthy)
})

it('repeated identical accidents are idempotent and an incomplete new quarantine write never overwrites prior quarantine', () => {
  const s=memory({[CORRUPT_KEY]:one,[CORRUPT_KEY+'.1']:two})
  preserveRecoveryRaw(s,two)
  expect(s.getItem(CORRUPT_KEY)).toBe(one)
  expect(s.getItem(CORRUPT_KEY+'.2')).toBeNull()
  const put = s.setItem
  s.setItem=(k,v)=>put(k,k===CORRUPT_KEY+'.2'?v.slice(0,4):v)
  expect(()=>preserveRecoveryRaw(s,three)).toThrow()
  expect(s.getItem(CORRUPT_KEY)).toBe(one)
  expect(s.getItem(CORRUPT_KEY+'.1')).toBe(two)
  expect(s.getItem(CORRUPT_KEY+'.2')).toBeNull()
})

it('export returns exact single original or reversible multi-accident envelope including pending unsaved accident', () => {
  const s=memory()
  // This is a public helper used by both recovery and ordinary backup UI.
  expect(typeof persistence.recoveryExportText).toBe('function')
  expect(persistence.recoveryExportText(s)).toBeNull()
  preserveRecoveryRaw(s,firstPair)
  expect(persistence.recoveryExportText(s)).toBe(firstPair)
  preserveRecoveryRaw(s,three)
  const packed=JSON.parse(persistence.recoveryExportText(s,one))
  expect(packed).toEqual({format:'easy-pro-recovery-history-v2',originals:[firstPair,three,one]})
  expect(JSON.parse(persistence.recoveryExportText(s,three)).originals).toEqual([firstPair,three])
})
