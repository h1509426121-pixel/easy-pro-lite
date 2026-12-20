import { describe, expect, it } from 'vitest'

import { BACKUP_KEY, CORRUPT_KEY, DEVICE_KEY, STORE_KEY, loadDevice, loadDocument, saveDevice, saveDocument, snapshotDocument } from '../src/core/store.js'
import { emptyDocument, newDeviceDocument } from '../src/core/schema.js'

const memoryStorage = () => {
  const map = new Map()
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => void map.set(key, String(value)),
    removeItem: (key) => void map.delete(key),
    get size() {
      return map.size
    },
    key: (i) => [...map.keys()][i] ?? null,
    _map: map,
  }
}

describe('写入即落盘', () => {
  it('保存后可原样读回', () => {
    const storage = memoryStorage()
    const doc = newDeviceDocument()
    saveDocument(storage, doc)
    expect(loadDocument(storage)).toEqual({ document: doc, warning: '' })
  })

  it('回读不一致时抛错，不假装写成功', () => {
    const storage = memoryStorage()
    storage.setItem = (key, value) => {
      if (key === STORE_KEY) storage._map.set(key, String(value).slice(0, 10))
      else storage._map.set(key, String(value))
    }
    expect(() => saveDocument(storage, emptyDocument())).toThrow(/写入校验失败/)
  })

  it('存储写满时抛错', () => {
    const storage = memoryStorage()
    storage.setItem = () => {
      throw new Error('QuotaExceededError')
    }
    expect(() => saveDocument(storage, emptyDocument())).toThrow()
  })

  it('全新设备没有数据时不报异常', () => {
    expect(loadDocument(memoryStorage())).toEqual({ document: null, warning: '' })
  })
})

describe('损坏兜底', () => {
  it('主数据损坏时保留原内容并回退到快照', () => {
    const storage = memoryStorage()
    const doc = newDeviceDocument()
    saveDocument(storage, doc)
    snapshotDocument(storage)
    storage.setItem(STORE_KEY, '{"sets":')
    const loaded = loadDocument(storage)
    expect(loaded.document).toEqual(doc)
    expect(loaded.warning).toContain('回退')
    expect(storage.getItem(CORRUPT_KEY)).toBe('{"sets":')
  })

  it('结构不合法同样按损坏处理', () => {
    const storage = memoryStorage()
    storage.setItem(STORE_KEY, JSON.stringify({ _schemaVersion: 3 }))
    const loaded = loadDocument(storage)
    expect(loaded.document).toBeNull()
    expect(storage.getItem(CORRUPT_KEY)).toBeTruthy()
    expect(storage.getItem(BACKUP_KEY)).toBeNull()
  })
})

describe('设备设置', () => {
  it('缺省值与读写', () => {
    const storage = memoryStorage()
    expect(loadDevice(storage)).toMatchObject({ theme: 'system', subs: {} })
    expect(loadDevice(storage)).not.toHaveProperty('mapMode')
    saveDevice(storage, { ...loadDevice(storage), theme: 'dark', defaultProfileId: 'p1' })
    expect(loadDevice(storage)).toMatchObject({ theme: 'dark', defaultProfileId: 'p1' })
    expect(storage.getItem(DEVICE_KEY)).toBeTruthy()
  })

  it('设置损坏时回到缺省值', () => {
    const storage = memoryStorage()
    storage.setItem(DEVICE_KEY, 'nope')
    expect(loadDevice(storage).theme).toBe('system')
  })
})
