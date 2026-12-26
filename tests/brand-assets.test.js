import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
const location = path => new URL('../' + path, import.meta.url)
const legacy = /android-icon\.webp|gym-icon-(?:192|512)\.svg/i
const sourceRoots = ['src', 'public', 'android-shell', '.github/workflows', 'scripts']
const textAsset = /\.(?:js|jsx|mjs|cjs|css|html|xml|java|json|webmanifest|md|yml|yaml|sh|svg|py)$/i
const textFiles = path => readdirSync(location(path), { withFileTypes: true }).flatMap(entry => {
  const name = path + '/' + entry.name
  return entry.isDirectory() ? textFiles(name) : textAsset.test(name) ? [name] : []
})
const mascotFiles = ['app-icon.png', 'mascot-completed.png', 'mascot-empty.png', 'mascot-pr.png', 'mascot-rest.png']

describe('品牌图标只使用现有小人 IP', () => {
  it('旧品牌图标不再存在于公开资源或参考图标档案', () => {
    expect(readdirSync(location('public/icons')).sort()).toEqual(mascotFiles)
    expect(existsSync(location('ref-assets/icons/android-icon.webp'))).toBe(false)
    expect(existsSync(location('ref-assets/icons/gym-icon-192.svg'))).toBe(false)
    expect(existsSync(location('ref-assets/icons/gym-icon-512.svg'))).toBe(false)
  })

  it('现有品牌艺术资源保持可用，包括 PR 小人', () => {
    for (const name of mascotFiles) {
      const bytes = readFileSync(location('public/icons/' + name))
      expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
      expect(bytes.readUInt32BE(16)).toBe(512)
      expect(bytes.readUInt32BE(20)).toBe(512)
    }
  })

  it('网页/PWA/安卓图标与开屏路径仍使用现有小人，普通哑铃导航符号不动', () => {
    const html = read('index.html')
    expect(html).toContain('rel="icon" type="image/png" href="./icons/app-icon.png"')
    expect(html).toContain('rel="apple-touch-icon" href="./icons/app-icon.png"')
    expect(JSON.parse(read('public/manifest.webmanifest')).icons).toEqual([
      { src: './icons/app-icon.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    ])
    expect(read('src/pages/SettingsDrawer.jsx')).toContain('src="./icons/app-icon.png"')
    const mascot = read('src/components/MascotIllustration.jsx')
    for (const name of ['completed', 'rest', 'empty']) expect(mascot).toContain('./icons/mascot-' + name + '.png')
    for (const path of ['.github/workflows/build-android.yml', 'android-shell/README.md', 'scripts/native-preflight-build.sh']) {
      expect(read(path)).toContain('public/icons/app-icon.png')
      expect(read(path)).toContain('public/icons/mascot-completed.png')
      expect(read(path)).not.toMatch(legacy)
    }
    expect(read('android-shell/config.xml')).toContain('<icon src="icon.png" />')
    expect(read('android-shell/config.xml')).toContain('name="AndroidWindowSplashScreenAnimatedIcon" value="splash.png"')
    expect(read('src/components/Chrome.jsx')).toContain("label: '训练', icon: 'dumbbell'")
    expect(read('src/components/Icon.jsx')).toContain('dumbbell: <path')
  })

  it('全部活跃前端、安卓和打包文本不存在旧图标引用', () => {
    for (const path of ['index.html', ...sourceRoots.flatMap(textFiles)]) expect(read(path), path).not.toMatch(legacy)
  })

  it('后续开发提示不再要求使用废弃图标', () => {
    for (const path of ['.gitignore', 'OVERNIGHT_PROMPT.md', 'SPEC_AND_PROMPT.md']) {
      expect(read(path)).not.toMatch(legacy)
      expect(read(path)).toContain('public/icons/app-icon.png')
    }
  })

  it('网页、PWA、关于页统一显示 Easy Pro，安卓身份不变', () => {
    expect(read('index.html')).toContain('<title>Easy Pro</title>')
    expect(read('index.html')).toContain('name="apple-mobile-web-app-title" content="Easy Pro"')
    const manifest = JSON.parse(read('public/manifest.webmanifest'))
    expect(manifest.name).toBe('Easy Pro')
    expect(manifest.short_name).toBe('Easy Pro')
    const settings = read('src/pages/SettingsDrawer.jsx')
    expect(settings).toContain("about: '关于 Easy Pro'")
    expect(settings).toContain("row('关于 Easy Pro'")
    expect(settings).toContain('<strong className="t-head">Easy Pro</strong>')
    expect(settings).not.toContain('Easy Pro Lite')
    expect(read('android-shell/config.xml')).toContain('id="io.github.h1509426121pixel.easypro.lite"')
    expect(read('android-shell/config.xml')).toContain('<name>Easy Pro</name>')
    expect(JSON.parse(read('package.json')).name).toBe('easy-pro')
  })

  it('历史开发提示明确不再有效，当前产品规则聚合到根目录 README', () => {
    for (const path of ['OVERNIGHT_PROMPT.md', 'SPEC_AND_PROMPT.md']) {
      const preamble = read(path).split('\n').slice(0, 9).join('\n')
      expect(preamble).toContain('历史档案')
      expect(preamble).toContain('已被取代')
      expect(preamble).toContain('README.md')
    }
    const current = read('README.md')
    for (const rule of ['地图 / 训练 / 数据', '昵称', '通用健身房', '旧共享通道', '训练搭子', '个人云备份', '应用体验统计', 'public/icons/app-icon.png']) {
      expect(current).toContain(rule)
    }
  })
})
