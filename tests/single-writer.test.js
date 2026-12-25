import { expect, it, vi } from 'vitest'
import { WRITER_LOCK, guardStorage, singleWriterPage } from '../src/core/singleWriter.js'

it('keeps the lock across repeated checks; revokes even stale callbacks before releasing', async () => {
  let canWrite
  const request = vi.fn(async (name, options, run) => {
    expect(name).toBe(WRITER_LOCK)
    expect(options).toEqual({mode:'exclusive', ifAvailable:true})
    await run({name})
    expect(canWrite()).toBe(false)
  })
  const onStop=vi.fn(() => expect(canWrite()).toBe(false))
  const writer=singleWriterPage({locks:{request},onState:vi.fn(),onStart:check=>canWrite=check,onStop})
  const held=writer.check(); await writer.check()
  expect(canWrite()).toBe(true)
  const backend={getItem:vi.fn(),setItem:vi.fn(),removeItem:vi.fn()}, s=guardStorage(backend,canWrite)
  s.setItem('a','1');expect(backend.setItem).toHaveBeenCalledTimes(1)
  writer.dispose();writer.dispose();await held
  for(const op of [()=>s.getItem('a'),()=>s.setItem('a','2'),()=>s.removeItem('a')]) expect(op).toThrow('已结束写入')
  expect(onStop).toHaveBeenCalledTimes(1);expect(request).toHaveBeenCalledTimes(1);expect(backend.setItem).toHaveBeenCalledTimes(1)
})
it('never offers an override when another holder exists or the browser refuses a known lock', async () => {
  const onStart=vi.fn(),onState=vi.fn(),locks={request:vi.fn(async(_,__,fn)=>fn(null))}
  const page=singleWriterPage({locks,onState,onStart,onStop:vi.fn()})
  await page.check();expect(onState).toHaveBeenLastCalledWith('busy');page.continueLegacy()
  locks.request.mockRejectedValueOnce(new Error('refused'))
  await page.check();expect(onState).toHaveBeenLastCalledWith('error');page.continueLegacy()
  expect(onStart).not.toHaveBeenCalled()
})
it('allows legacy mode only on explicit confirmation in an unsupported client', async () => {
  const onStart=vi.fn(),onState=vi.fn(),page=singleWriterPage({locks:undefined,onState,onStart,onStop:vi.fn()})
  await page.check();expect(onState).toHaveBeenLastCalledWith('unsupported');expect(onStart).not.toHaveBeenCalled()
  page.continueLegacy();page.continueLegacy();expect(onStart).toHaveBeenCalledTimes(1)
  page.dispose();expect(onStart.mock.calls[0][0]()).toBe(false)
})
