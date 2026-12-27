import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'

import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { FRIEND_TRIAL_CSP } from './src/core/friendTrialConfig.js'

import { embedUpgradeBuildId, writeOtaManifest } from './scripts/write-ota-manifest.mjs'

const DIST = fileURLToPath(new URL('./dist', import.meta.url))

/** 每次 vite build 收尾自动写 dist/manifest-ota.json：网页版与 APK 走同一套产物，壳靠它做后台原子热更新。 */
const otaManifest = () => ({
  name: 'easy-pro-ota-manifest',
  apply: 'build',
  closeBundle() {
    const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
    embedUpgradeBuildId(DIST)
    const manifest = writeOtaManifest(DIST, Date.now(), version)
    console.log(`manifest-ota.json：${Object.keys(manifest.files).length} 个文件，version ${manifest.version}`)
  },
})

const trialFence = () => ({
  name: 'easy-pro-trial-network-fence',
  transformIndexHtml: {
    order: 'pre',
    handler(html) {
      return html.replace('<head>', '<head>\n    <meta http-equiv="Content-Security-Policy" content="'+FRIEND_TRIAL_CSP+'" />')
        .replace('<title>Easy Pro</title>','<title>Easy Pro 试用版</title>')
        .replace('name="apple-mobile-web-app-title" content="Easy Pro"','name="apple-mobile-web-app-title" content="Easy Pro 试用版"')
        .replace('    <link rel="manifest" href="./manifest.webmanifest" />','')
    },
  },
})
export default defineConfig(({mode}) => {
  const trial=loadEnv(mode,process.cwd(),'VITE_').VITE_EASY_FRIEND_TRIAL_STAGE1==='true'
  return {
  base: './',
  plugins: [react(), ...(trial?[trialFence()]:[otaManifest()])],
  test: {
    environment: 'node',
    include: ['tests/**/*.test.js'],
  },
}})
