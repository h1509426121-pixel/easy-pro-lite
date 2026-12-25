import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolveBuildPolicy, renderAndroidConfig, verifyBadging } from '../scripts/android-build-policy.mjs'
const credentials = {KEYSTORE:'1',STORE_PASS:'2',KEY_PASS:'3',KEY_ALIAS:'4'}
const release = {version:'1.0.46',eventName:'push',refType:'branch',refName:'main',credentials}
const xml = readFileSync(new URL('../android-shell/config.xml', import.meta.url),'utf8')
describe('Android package identity and safety',()=>{
  it('rejects unsigned or partially signed release, never silently downgrades',()=>{
    for(const name of Object.keys(credentials)) {
      expect(()=>resolveBuildPolicy({...release,credentials:{...credentials,[name]:''}})).toThrow(/签名/)
    }
  })
  it('permits debug only by explicit manual dispatch and never names it like production',()=>{
    const policy = resolveBuildPolicy({...release,eventName:'workflow_dispatch',requestedMode:'debug',credentials:{}})
    expect(policy).toMatchObject({mode:'debug',artifactName:'easy-pro-debug-apk',fileName:'easy-pro-debug-test.apk'})
    expect(()=>resolveBuildPolicy({...release,requestedMode:'debug'})).toThrow(/手动/)
    expect(resolveBuildPolicy(release)).toMatchObject({mode:'release',artifactName:'easy-pro-apk',fileName:'easy-pro.apk'})
  })
  it('uses package version for manifest, strictly verifies release tags and bounded monotonic codes',()=>{
    const p=resolveBuildPolicy({...release,refType:'tag',refName:'v1.0.46'})
    expect(p).toMatchObject({version:'1.0.46',code:10046})
    expect(resolveBuildPolicy({...release,version:'1.1.0'}).code).toBeGreaterThan(p.code)
    for(const version of ['1.0.100','1.100.0','01.0.1','1.0.46-beta','999999.0.1']) {
      expect(()=>resolveBuildPolicy({...release,version})).toThrow(/版本/)
    }
    expect(()=>resolveBuildPolicy({...release,refType:'tag',refName:'v1.0.45'})).toThrow(/标签/)
    const config=renderAndroidConfig(xml,p,'https://example.github.io/project/')
    expect(config).toContain('version="1.0.46" android-versionCode="10046"')
    expect(config).not.toContain('__PAGES_URL__')
    expect(config).not.toContain('__ANDROID_VERSION')
    expect(()=>renderAndroidConfig(xml,p,'https://example.github.io/project/" invalid')).toThrow()
  })
  it('rejects mismatched actual APK metadata',()=>{
    const p=resolveBuildPolicy(release)
    const valid="package: name='io.github.h1509426121pixel.easypro.lite' versionCode='10046' versionName='1.0.46' platformBuildVersionName='15'"
    expect(()=>verifyBadging(valid,p)).not.toThrow()
    for(const wrong of [valid.replace('10046','10035'),valid.replace('1.0.46','1.0.35'),valid.replace('easypro.lite','easypro.other'),'']) {
      expect(()=>verifyBadging(wrong,p)).toThrow()
    }
  })
})
