// Run after npm run build. Uses Node 22+ and Chrome/Chromium, no driver package.
// Every run has a new local origin and disposable profile. Never points at a live app.
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, sep, extname } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const root = resolve(process.argv[2] || 'dist')
await readFile(join(root, 'index.html'))
const prefix = '/easy-pro-lite/'
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json' }
const errors = []
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost')
    if (!url.pathname.startsWith(prefix)) throw Error('unknown path')
    const name = decodeURIComponent(url.pathname.slice(prefix.length)) || 'index.html'
    const path = resolve(root, name)
    if (!path.startsWith(root + sep)) throw Error('outside dist')
    const body = await readFile(path)
    res.writeHead(200, {
      'Content-Type': mime[extname(path)] || 'application/octet-stream',
      'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'",
    }).end(body)
  } catch {
    if (!req.url.endsWith('/favicon.ico')) errors.push('Missing local asset: ' + req.url)
    res.writeHead(404).end()
  }
})
await new Promise(done => server.listen(0, '127.0.0.1', done))
const url = 'http://127.0.0.1:' + server.address().port + prefix
const profile = await mkdtemp(join(tmpdir(), 'easy-pro-smoke-'))
const child = spawn(process.env.CHROME_BIN || 'google-chrome', [
  '--headless', '--disable-background-networking', '--disable-dev-shm-usage', '--no-first-run',
  '--no-default-browser-check', '--remote-debugging-pipe', '--user-data-dir=' + profile,
  // For restricted test containers only; hosted runners use the browser sandbox by default.
  ...(process.env.SMOKE_CONTAINER === '1' ? ['--no-sandbox', '--single-process', '--no-zygote'] : []),
  'about:blank',
], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] })
const pending = new Map()
let id = 0, buffer = '', sessionId, terminated
const stop = reason => {
  terminated = reason
  for (const { reject } of pending.values()) reject(reason)
  pending.clear()
}
child.on('error', stop)
child.on('exit', (code, signal) => stop(Error('Chrome exited (' + (signal || code) + ')')))
child.stdio[3].on('error', stop)
child.stdio[4].setEncoding('utf8').on('data', data => {
  buffer += data
  let end
  while ((end = buffer.indexOf('\0')) >= 0) {
    const msg = JSON.parse(buffer.slice(0, end))
    buffer = buffer.slice(end + 1)
    if (pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      msg.error ? reject(Error(msg.error.message)) : resolve(msg.result)
    } else if (msg.method === 'Runtime.exceptionThrown') {
      errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text)
    }
  }
})
function cdp(method, params = {}, session = sessionId) {
  if (terminated) return Promise.reject(terminated)
  const req = { method, params, sessionId: session, id: ++id }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(req.id); reject(Error('CDP timeout: ' + method)) }, 15000)
    pending.set(req.id, { resolve: v => { clearTimeout(timer); resolve(v) }, reject: e => { clearTimeout(timer); reject(e) } })
    child.stdio[3].write(JSON.stringify(req) + '\0')
  })
}
async function evaluate(expression) {
  const r = await cdp('Runtime.evaluate', { expression, returnByValue: true })
  if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
  return r.result.value
}
async function wait(label, expression) {
  const until = Date.now() + 10000
  do {
    if (errors.length) throw Error(errors.join('\n'))
    if (await evaluate('Boolean(' + expression + ')')) return
    await sleep(70)
  } while (Date.now() < until)
  throw Error('Timed out: ' + label)
}
const select = s => 'document.querySelector(' + JSON.stringify(s) + ')'
const click = async (label, expression) => {
  await wait(label, '(' + expression + ') && !(' + expression + ').disabled')
  await evaluate('(' + expression + ').click()')
}
const tab = name => "[...document.querySelectorAll('nav[aria-label=主导航] button')].find(b => b.textContent.trim()===" + JSON.stringify(name) + ')'
const record = select('[data-screen=data][aria-hidden=false] .data-body-record')
const weight = select('[role=dialog] input[aria-label^=体重]')
try {
  const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' })
  ;({ sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true }))
  await cdp('Runtime.enable')
  await cdp('Page.enable')
  await cdp('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true })
  // Actual new install: exercise onboarding instead of bypassing it with a fixture.
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `window.readyScreens=[];
    window.EasyProShell={markReady(){window.readyScreens.push(document.querySelector('#root h1, #root h2')?.textContent||'')},setCanCloseLayer(){},setTheme(){}};` })
  await cdp('Page.navigate', { url })
  const nickname = select('input[name=nickname]')
  const start = "[...document.querySelectorAll('button')].find(b => b.textContent.trim()==='开始使用')"
  await wait('first launch nickname field', nickname)
  await wait('native-ready onboarding', "window.readyScreens.includes('怎么称呼你？')")
  if (await evaluate("document.body.textContent.includes('应用体验统计')")) throw Error('First launch contains deferred experience explanation')
  if (!await evaluate("[...document.querySelectorAll('button')].filter(b => b.textContent.trim()==='恢复已有记录').length===1")) throw Error('First launch is missing the single early recovery entry')
  await click('submit blank nickname for validation', start)
  await wait('blank nickname produces validation', "document.querySelector('[role=alert]')?.textContent.includes('请输入昵称')")
  if (await evaluate("Boolean(localStorage.getItem('easy-pro-store-v1'))")) throw Error('Fresh onboarding wrote data before consent')
  await evaluate(`{
    const i=${nickname};Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '合成体验用户');
    i.dispatchEvent(new Event('input', {bubbles:true}));
  }`)
  await click('continue to optional plan', start)
  await wait('optional plan setup', "[...document.querySelectorAll('h1')].some(h=>h.textContent.includes('如何开始训练？'))")
  if (await evaluate("Boolean(localStorage.getItem('easy-pro-store-v1'))")) throw Error('Onboarding saved before final choice')
  if (await evaluate("document.body.textContent.includes('恢复已有记录')")) throw Error('Plan choice duplicates the first-screen recovery entry')
  await click('skip optional plan', "[...document.querySelectorAll('button')].find(b => b.getAttribute('aria-label')==='自由训练')")
  await wait('nickname and unique local identity saved', "JSON.parse(localStorage.getItem('easy-pro-store-v1'))?.profiles?.[0]?.name==='合成体验用户'")
  const pid = await evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).profiles[0].id")
  await wait('fresh generic profile', "JSON.parse(localStorage.getItem('easy-pro-store-v1')).profiles[0].gymMode==='generic'")
  if (!pid || await evaluate("Boolean(JSON.parse(localStorage.getItem('easy-pro-cloud-v1')||'{}').roomKey)")) throw Error('Fresh device identity missing or cloud unexpectedly active')
  await click('rendered primary navigation', tab('地图'))
  const enableMap = "[...document.querySelectorAll('button')].find(b => b.textContent.trim()==='启用这份地图')"
  await wait('generic gym neutral map', enableMap)
  await click('opt into mapped gym', enableMap)
  await wait('lazy map rendered', select('[data-screen=map][aria-hidden=false] [aria-label=搜索器械]'))
  await click('data tab', tab('数据'))
  await click('record a measurement', record)
  await wait('measurement editor', weight)
  await evaluate(`{
    const i = ${weight};
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '63.7');
    i.dispatchEvent(new Event('input', {bubbles:true}));
  }`)
  await click('enabled save button', "[...document.querySelectorAll('[role=dialog] button')].find(b => b.textContent.trim()==='保存')")
  await wait('saved to local store', "JSON.parse(localStorage.getItem('easy-pro-store-v1'))?.bodyStats?.some(s => s.weight === 63.7)")
  await evaluate('window.__smokeBeforeReload = true')
  await cdp('Page.reload', { ignoreCache: true })
  await wait('fresh document after reload', 'location.href === ' + JSON.stringify(url) + ' && !window.__smokeBeforeReload && !!(' + tab('数据') + ')')
  await wait('stable identity after reload', "JSON.parse(localStorage.getItem('easy-pro-store-v1')).profiles[0].id===" + JSON.stringify(pid))
  await click('data tab after reload', tab('数据'))
  await click('reopen measurement', record)
  await wait('saved value visible after reload', weight + "?.value === '63.7'")
  if (errors.length) throw Error(errors.join('\n'))
  console.log('PASS: nickname gate / native-ready, generic opt-in map, edit/save, stable identity on reload, read back via UI (local only)')
} finally {
  child.kill()
  await new Promise(done => { server.close(done); server.closeAllConnections() })
  if (child.exitCode === null && child.signalCode === null && child.pid) {
    await Promise.race([new Promise(done => child.once('exit', done)), sleep(2000)])
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 3 })
}
