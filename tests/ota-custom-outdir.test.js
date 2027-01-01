import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it, expect } from 'vitest'
import { buildManifest } from '../scripts/write-ota-manifest.mjs'

describe('OTA build output directory', () => {
  it('writes its marker and matching manifest into the requested output folder', () => {
    const dir = mkdtempSync(join(tmpdir(), 'easy-ota-outdir-'))
    try {
      execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', dir], {
        cwd: new URL('..', import.meta.url), env: { ...process.env, VITE_EASY_FRIEND_TRIAL_STAGE1: 'false' }, stdio: 'pipe',
      })
      expect(existsSync(join(dir, 'manifest-ota.json'))).toBe(true)
      expect(readFileSync(join(dir, 'index.html'), 'utf8')).toMatch(/name="easy-pro-upgrade-build" content="[0-9a-f]{16}"/)
      const manifest = JSON.parse(readFileSync(join(dir, 'manifest-ota.json'), 'utf8'))
      expect(manifest.files).toEqual(buildManifest(dir).files)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  }, 20000)
})
