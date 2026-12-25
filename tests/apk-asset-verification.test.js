import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const python = spawnSync('python3', ['--version']).status===0
const verifier = fileURLToPath(new URL('../scripts/verify-apk-assets.py', import.meta.url))
const roots=[]
const hash=b=>createHash('sha256').update(b).digest('hex')
const fingerprint=files=>hash(Object.keys(files).sort().map(p=>p+':'+files[p]).join('\n')).slice(0,16)
const files={'index.html':'<html>test</html>','assets/main.js':'window.ready=true','icons/app.png':'not real pixels'}
const currentManifest=()=> {
  const hashes=Object.fromEntries(Object.entries(files).map(([p,b])=>[p,hash(b)]))
  return {schema:1,version:fingerprint(hashes),builtAt:123456,appVersion:'1.0.46',files:hashes}
}
function fixture(options={}){
  const root=mkdtempSync(join(tmpdir(),'easy-apk-fixture-')); roots.push(root)
  const manifest=options.manifest ?? currentManifest()
  const expected=options.raw ?? JSON.stringify(manifest)
  const apkManifest=options.apkManifest ?? expected
  const zipItems=[['assets/www/manifest-ota.json',apkManifest],...Object.entries(files).map(([p,b])=>['assets/www/'+p,b]),['assets/www/cordova.js','bridge'],['assets/www/cordova_plugins.js','plugins'],['AndroidManifest.xml','native']]
  if(options.alter) options.alter(zipItems)
  const apk=join(root,'test.apk'), path=join(root,'manifest.json')
  writeFileSync(path,expected)
  const r=spawnSync('python3',['-c', 'import json, sys, zipfile\nwith zipfile.ZipFile(sys.argv[1],"w") as z:\n for name,body in json.load(sys.stdin): z.writestr(name,body)',apk],{input:JSON.stringify(zipItems),encoding:'utf8'})
  expect(r.status,r.stderr).toBe(0)
  return spawnSync('python3',[verifier,apk,path],{encoding:'utf8'})
}
afterEach(()=>roots.splice(0).forEach(p=>rmSync(p,{recursive:true,force:true})))
describe.skipIf(!python)('embedded OTA asset verification',()=>{
  it('accepts exact expected manifest and SHA-verified assets including only known Cordova additions',()=>{
    const r=fixture()
    expect(r.status,r.stderr).toBe(0)
  })
  it('rejects an absent, changed or empty embedded resource',()=>{
    for(const replacement of [undefined,'malicious','']) {
      const r=fixture({alter(items){const i=items.findIndex(x=>x[0]==='assets/www/assets/main.js');if(replacement===undefined) items.splice(i,1);else items[i][1]=replacement}})
      expect(r.status,r.stderr).not.toBe(0)
      expect(r.stderr).toMatch(/assets\/main\.js/)
    }
  })
  it('rejects extra unlisted files, malformed paths, and duplicate ZIP paths',()=>{
    for(const p of ['assets/www/extra.json','assets/www/../bad','assets/www/assets/./main.js','assets/www/assets/main.js','assets/www/assets\\main.js']) {
      const r=fixture({alter(items){items.push([p,'injected'])}})
      expect(r.status,r.stderr).not.toBe(0)
      expect(r.stderr).toMatch(/extra|unsafe|duplicate|unexpected/i)
    }
  })
  it('rejects wrong embedded manifest or absent manifest',()=>{
    expect(fixture({apkManifest:'{}'}).status).not.toBe(0)
    expect(fixture({alter(items){items.shift()}}).status).not.toBe(0)
  })
  it('rejects malformed digests, paths, invalid version fingerprint and duplicate JSON keys',()=>{
    for(const alter of [
      m=>{m.files['assets/main.js']='bad'},
      m=>{m.files['assets/../main.js']=m.files['assets/main.js']},
      m=>{m.version='0'.repeat(16)},
      m=>{delete m.files['index.html']},
      m=>{m.files['cordova.js']=hash('bridge');m.version=fingerprint(m.files)},
    ]) {
      const manifest=currentManifest();alter(manifest)
      const r=fixture({manifest})
      expect(r.status,r.stderr).not.toBe(0)
    }
    const r=fixture({raw:JSON.stringify(currentManifest()).replace('"schema":1','"schema":1,"schema":1')})
    expect(r.status,r.stderr).not.toBe(0)
    expect(r.stderr).toMatch(/duplicate/i)
  })
})
it('runs complete embedded APK verification before artifact upload',()=>{
  const workflow=readFileSync(new URL('../.github/workflows/build-android.yml',import.meta.url),'utf8')
  expect(workflow).toContain('scripts/verify-apk-assets.py "$apk" dist/manifest-ota.json')
  expect(workflow.indexOf('scripts/verify-apk-assets.py')).toBeLessThan(workflow.indexOf('actions/upload-artifact'))
})
