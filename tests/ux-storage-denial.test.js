import { expect, it, vi } from 'vitest'
import { guardStorage, StorageAccessError } from '../src/core/singleWriter.js'

it('a denied read latches the page against further reads, writes, or deletes until a fresh guarded session', () => {
  const raw = {
    getItem: vi.fn().mockImplementationOnce(() => { throw new Error('Synthetic denied') }).mockReturnValue('original'),
    setItem: vi.fn(), removeItem: vi.fn(),
  }
  const store = guardStorage(raw, () => true)
  expect(() => store.getItem('main')).toThrow(StorageAccessError)
  expect(() => store.getItem('main')).toThrow(StorageAccessError)
  expect(() => store.setItem('main','replacement')).toThrow(StorageAccessError)
  expect(() => store.removeItem('main')).toThrow(StorageAccessError)
  expect(raw.getItem).toHaveBeenCalledTimes(1)
  expect(raw.setItem).not.toHaveBeenCalled()
  expect(raw.removeItem).not.toHaveBeenCalled()
  expect(guardStorage(raw, () => true).getItem('main')).toBe('original')
})

it('a normal atomic quota write failure is not confused with read denial', () => {
  const raw = { getItem: () => 'original', setItem: () => { throw new Error('quota') } }
  const store = guardStorage(raw, () => true)
  expect(() => store.setItem('main','replacement')).toThrow('quota')
  expect(store.getItem('main')).toBe('original')
})
