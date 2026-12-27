import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { MANIFEST_NAME, aggregateVersion, buildManifest, listBuildFiles, writeOtaManifest, embedUpgradeBuildId } from '../scripts/write-ota-manifest.mjs'

const roots = []
const sha256 = (content) => createHash('sha256').update(content).digest('hex')

/** 在系统临时目录里造一份假的 dist 产物（不进仓库，测完即删）。 */
const fixture = (files) => {
  const dir = mkdtempSync(join(tmpdir(), 'easy-pro-ota-'))
  roots.push(dir)
  for (const [path, content] of Object.entries(files)) {
    const target = join(dir, path)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, content)
  }
  return dir
}

afterEach(() => {
  while (roots.length) rmSync(roots.pop(), { recursive: true, force: true })
})

describe('热更新清单 manifest-ota.json', () => {
  it('扫描 dist 全部产出（index.html / assets/* / icons/* / manifest.webmanifest），清单自身不算', () => {
    const dir = fixture({
      'index.html': '<!doctype html>',
      'manifest.webmanifest': '{"name":"Easy Pro"}',
      'assets/index-a1b2.js': 'console.log(1)',
      'assets/index-c3d4.css': '.app{}',
      'icons/app-icon.png': 'png',
    })
    expect(listBuildFiles(dir)).toEqual(['assets/index-a1b2.js', 'assets/index-c3d4.css', 'icons/app-icon.png', 'index.html', 'manifest.webmanifest'])
  })

  it('逐个文件记 SHA-256：壳把新版本全部下载并逐个校验通过才允许切换', () => {
    const dir = fixture({ 'index.html': '<!doctype html>', 'assets/index.js': 'console.log(1)' })
    const manifest = buildManifest(dir, 1797351582000)
    expect(manifest.schema).toBe(1)
    expect(manifest.builtAt).toBe(1797351582000)
    expect(manifest.files).toEqual({ 'index.html': sha256('<!doctype html>'), 'assets/index.js': sha256('console.log(1)') })
    expect(manifest.version).toMatch(/^[0-9a-f]{16}$/)
  })

  it('版本是内容指纹：同一份产物版本相同，任一文件的内容或路径变了版本就变', () => {
    const a = fixture({ 'index.html': 'a', 'assets/app.js': 'x' })
    const b = fixture({ 'index.html': 'a', 'assets/app.js': 'x' })
    const c = fixture({ 'index.html': 'a', 'assets/app.js': 'y' })
    const d = fixture({ 'index.html': 'a', 'assets/app2.js': 'x' })
    expect(buildManifest(a).version).toBe(buildManifest(b).version)
    expect(buildManifest(c).version).not.toBe(buildManifest(a).version)
    expect(buildManifest(d).version).not.toBe(buildManifest(a).version)
    // 聚合只看「路径:摘要」，与对象里的顺序无关
    expect(aggregateVersion({ b: '2', a: '1' })).toBe(aggregateVersion({ a: '1', b: '2' }))
  })

  it('发布清单携带可读应用版本，内容指纹仍由实际文件决定', () => {
    const dir = fixture({ 'index.html': 'demo' })
    const manifest = writeOtaManifest(dir, 42, '1.0.31')
    expect(manifest.appVersion).toBe('1.0.31')
    expect(manifest.version).toBe(buildManifest(dir).version)
    expect(JSON.parse(readFileSync(join(dir, MANIFEST_NAME), 'utf8')).appVersion).toBe('1.0.31')
  })

  it('写出的清单能原样读回，且不会再把自己算进下一版', () => {
    const dir = fixture({ 'index.html': '<!doctype html>', 'assets/app.js': 'x' })
    const written = writeOtaManifest(dir, 42)
    const raw = JSON.parse(readFileSync(join(dir, MANIFEST_NAME), 'utf8'))
    expect(raw).toEqual(written)
    expect(Object.keys(raw.files)).not.toContain(MANIFEST_NAME)
    // 再跑一次版本不变：网页版与 APK 走同一套产物，两边的清单必须一致
    expect(buildManifest(dir).version).toBe(written.version)
  })
})

it('embeds a deterministic identity of the entire local artifact in the matching HTML, independent of clock or online manifest',()=>{
 const folder=mkdtempSync(join(tmpdir(),'easy-pre-upgrade-identity-'))
 try {
  writeFileSync(join(folder,'index.html'),'<html><head></head><body></body></html>')
  writeFileSync(join(folder,'app.js'),'old')
  const one=embedUpgradeBuildId(folder)
  expect(one).toMatch(/^[0-9a-f]{16}$/)
  const html=()=>readFileSync(join(folder,'index.html'),'utf8')
  expect(html()).toContain('name="easy-pro-upgrade-build" content="'+one+'"')
  expect(embedUpgradeBuildId(folder)).toBe(one)
  expect(html().match(/easy-pro-upgrade-build/g)).toHaveLength(1)
  writeFileSync(join(folder,'app.js'),'new same semantic version')
  const two=embedUpgradeBuildId(folder)
  expect(two).not.toBe(one)
  expect(html()).toContain('name="easy-pro-upgrade-build" content="'+two+'"')
  const manifest=writeOtaManifest(folder,1,'1.0.65')
  expect(manifest.files['index.html']).toBe(buildManifest(folder).files['index.html'])
 } finally {rmSync(folder,{recursive:true,force:true})}
})
