import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8')
const light = css.match(/:root\s*\{([^}]+)\}/s)[1]
const dark = css.match(/\[data-theme='dark'\]\s*\{([^}]+)\}/s)[1]
function lookup(block, token) { return block.match(new RegExp('--'+token+':\\s*([^;]+);'))?.[1].trim() }
function luminance(hex) {
  return [0.2126,0.7152,0.0722].reduce((sum,w,i)=> {
    const v = parseInt(hex.slice(i*2+1,i*2+3),16)/255
    return sum + w*(v<=.04045 ? v/12.92 : ((v+.055)/1.055)**2.4)
  },0)
}
function contrast(a,b) { const values=[luminance(a),luminance(b)].sort((x,y)=>x-y); return (values[1]+.05)/(values[0]+.05) }
describe('Easy Pro reusable visual tokens',()=>{
  it('keeps secondary and caption text readable on every regular surface in both themes',()=>{
    for(const theme of [light,dark]) for(const surface of ['bg','surface','surface-2','surface-3']) {
      expect(contrast(lookup(theme,'ink-2'),lookup(theme,surface)),surface).toBeGreaterThanOrEqual(4.5)
      expect(contrast(lookup(theme,'ink-3'),lookup(theme,surface)),surface).toBeGreaterThanOrEqual(4.5)
      for(const role of ['accent-text','danger','ok']) expect(contrast(lookup(theme,role),lookup(theme,surface)),role+' '+surface).toBeGreaterThanOrEqual(4.5)
    }
  })
  it('keeps the same base type sizes but scales them with browser font preferences',()=>{
    for(const [key,rem] of Object.entries({display:2,title:1.75,head:1.0625,body:.9375,sub:.8125,cap:.75})) {
      expect(parseFloat(lookup(light,'fs-'+key))).toBe(rem)
      expect(lookup(light,'fs-'+key)).toMatch(/rem$/)
    }
  })
  it('preserves the visual geometry and makes reusable rhythm explicit',()=>{
    expect(lookup(light,'tap')).toBe('44px')
    expect(lookup(light,'pad')).toBe('16px')
    expect(lookup(light,'radius')).toBe('16px')
    expect(lookup(light,'stack-gap')).toBe('12px')
  })
})
