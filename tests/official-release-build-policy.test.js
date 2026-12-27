import {describe,it,expect} from 'vitest'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import {versionCodeFor,renderAndroidConfig,verifyBadging,resolveBuildPolicy} from '../scripts/android-build-policy.mjs'
import {listBuildFiles,aggregateVersion} from '../scripts/write-ota-manifest.mjs'

const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8')
const pkg=JSON.parse(read('package.json')),lock=JSON.parse(read('package-lock.json'))
const pages=read('.github/workflows/deploy-pages.yml')
const android=read('.github/workflows/build-android.yml')
const preflight=read('.github/workflows/release-candidate-preflight.yml')
const native=read('android-shell/config.xml')
const trial=read('android-friend-trial/config.xml')
const priorPin='APK_SIGNER_SHA256'
const officialURL='https://h1509426121-pixel.github.io/easy-pro-lite/'
const version=pkg.version

describe('official release candidate policy',()=>{
 it('maintains official package/Pages URL and monotonic metadata',()=>{
  expect(version).toBe('1.0.63')
  expect([lock.version,lock.packages[''].version]).toEqual([version,version])
  const code=versionCodeFor(version)
  expect(code).toBe(10063)
  const config=renderAndroidConfig(native,{version,code},officialURL)
  expect(config).toContain('id="io.github.h1509426121pixel.easypro.lite"')
  expect(config).toContain('version="1.0.63" android-versionCode="10063"')
  expect(config).toContain(officialURL)
  expect(config).not.toContain('easypro-friend-trial.localhost')
  expect(trial).toContain('io.github.h1509426121pixel.easypro.lite.friendtrial')
  expect(verifyBadging("package: name='io.github.h1509426121pixel.easypro.lite' versionCode='10063' versionName='1.0.63'",{version,code})).toBeUndefined()
  expect(()=>verifyBadging("package: name='io.github.h1509426121pixel.easypro.lite.friendtrial' versionCode='10063' versionName='1.0.63'",{version,code})).toThrow()
 })
 it('never allows missing production signing inputs or an unpinned/mismatched previous signer',()=>{
  expect(()=>resolveBuildPolicy({version,eventName:'push',refType:'branch',refName:'main',credentials:{}})).toThrow()
  expect(android).toContain(priorPin)
  expect(android).toContain('Previous production signer fingerprint is not pinned')
  expect(android).toContain('APK signer differs from the expected certificate')
  expect(android).not.toContain('cover-install compatibility remains unverified')
  expect(android.indexOf('Previous production signer fingerprint is not pinned')).toBeLessThan(android.indexOf('cordova build android --release'))
  expect(android.indexOf('APK signer differs from the expected certificate')).toBeLessThan(android.indexOf('actions/upload-artifact'))
  expect(android).toContain("if: github.ref == 'refs/heads/main' || (github.ref_type == 'tag'")
  expect(android).toContain(officialURL)
 })
 it('enables release and V4 only for intended official artifacts, never enables trial routing there',()=>{
  for(const workflow of [pages,android,preflight]){
   expect(workflow).toContain('VITE_EASY_FRIEND_RELEASE:')
   expect(workflow).toContain('VITE_EASY_ACCOUNT_USERNAME_V4:')
   expect(workflow).toContain('VITE_EASY_ACCOUNT_SYNC_V4:')
   expect(workflow).toContain("VITE_EASY_FRIEND_TRIAL_STAGE1: 'false'")
   expect(workflow).toContain("VITE_EASY_FRIEND_TRIAL_STAGE2: 'false'")
   expect(workflow).toContain("VITE_EASY_TRIAL_SUPABASE_URL: ''")
   expect(workflow).toContain("VITE_EASY_TRIAL_SUPABASE_KEY: ''")
  }
  expect(pages).toContain("VITE_EASY_FRIEND_RELEASE: ${{ github.ref == 'refs/heads/main' && 'true' || 'false' }}")
  expect(android).toContain("VITE_EASY_FRIEND_RELEASE: ${{ steps.apk_policy.outputs.mode == 'release' && 'true' || 'false' }}")
  expect(pages).toMatch(/actions\/upload-pages-artifact@v3\s+if: github\.ref == 'refs\/heads\/main'/)
  expect(pages).toMatch(/deploy:\s+if: github\.ref == 'refs\/heads\/main'/)
  expect(preflight).toContain("VITE_EASY_FRIEND_RELEASE: 'true'")
  expect(preflight).toContain('contents: read')
  expect(preflight).not.toMatch(/secrets\.|vars\.|upload-artifact|upload-pages-artifact|deploy-pages|pages: write|id-token: write|git push|gh release/)
 })
})

// Runs only after the official-mode candidate compile in all three workflows.
// Validate contents and connectivity fences, not merely whether vite exited 0.
it.skipIf(process.env.EASYPRO_VERIFY_RELEASE_DIST!=='1')('official build has the original OTA/PWA contract and no staging host/key or trial branding',()=>{
 const dir=new URL('../dist/',import.meta.url).pathname
 const manifest=JSON.parse(readFileSync(join(dir,'manifest-ota.json'),'utf8'))
 const html=readFileSync(join(dir,'index.html'),'utf8')
 expect(manifest.schema).toBe(1)
 expect(manifest.appVersion).toBe(version)
 expect(manifest.version).toBe(aggregateVersion(manifest.files))
 expect(Object.keys(manifest.files).sort()).toEqual(listBuildFiles(dir))
 expect(html).toContain('<title>Easy Pro</title>')
 expect(html).toContain('rel="manifest"')
 expect(html).not.toContain('easypro-friend-trial.localhost')
 expect(html).not.toContain('试用版')
 expect(html).not.toContain('content="Easy Pro 试用版"')
 for(const [path,digest] of Object.entries(manifest.files)){
   const bytes=readFileSync(join(dir,path))
   expect(createHash('sha256').update(bytes).digest('hex')).toBe(digest)
   expect(path).not.toMatch(/training-schema1|backup.*\.json|manifest.*trial/i)
   if(/\.(html|js|webmanifest|json|css)$/i.test(path)){
     const text=bytes.toString('utf8')
     expect(text).not.toContain('ilrozzmlzneqtrujzlxo')
     expect(text).not.toContain('easypro-friend-trial.localhost')
     expect(text).not.toContain('Easy Pro 试用版')
   }
 }
})
