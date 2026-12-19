import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'

import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

import { writeOtaManifest } from './scripts/write-ota-manifest.mjs'

const DIST = fileURLToPath(new URL('./dist', import.meta.url))

/** 每次 vite build 收尾自动写 dist/manifest-ota.json：网页版与 APK 走同一套产物，壳靠它做后台原子热更新。 */
const otaManifest = () => ({
  name: 'easy-pro-ota-manifest',
  apply: 'build',
  closeBundle() {
    const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
    const manifest = writeOtaManifest(DIST, Date.now(), version)
    console.log(`manifest-ota.json：${Object.keys(manifest.files).length} 个文件，version ${manifest.version}`)
  },
})

export default defineConfig({
  base: './',
  plugins: [react(), otaManifest()],
  test: {
    environment: 'node',
    include: ['tests/**/*.test.js'],
  },
})
