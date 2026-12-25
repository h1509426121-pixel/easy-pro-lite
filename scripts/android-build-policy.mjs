// Keep installable APK identity and explicitly requested test builds separate.
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const credentialNames = ['KEYSTORE', 'STORE_PASS', 'KEY_PASS', 'KEY_ALIAS']
const packageName = 'io.github.h1509426121pixel.easypro.lite'

export function versionCodeFor(version) {
  const parts = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version)
  if (!parts) throw new Error('安卓版本必须是标准三段整数')
  const [major, minor, patch] = parts.slice(1).map(Number)
  const code = major * 10000 + minor * 100 + patch
  if (!Number.isSafeInteger(code) || code < 1 || code > 2100000000 || minor >= 100 || patch >= 100)
    throw new Error('安卓版本超出单调 versionCode 编码范围')
  return code
}

export function resolveBuildPolicy({ version, eventName, refType, refName, requestedMode, credentials }) {
  const code = versionCodeFor(version)
  const mode = requestedMode || 'release'
  if (!['release', 'debug'].includes(mode)) throw new Error('未知安卓构建类型')
  if (mode === 'debug' && eventName !== 'workflow_dispatch') throw new Error('debug 仅能手动请求')
  if (refType === 'tag' && refName !== 'v' + version) throw new Error('发布标签与应用版本不一致')
  if (mode === 'release' && credentialNames.some(name => !String(credentials?.[name] || '').trim()))
    throw new Error('正式 APK 签名配置不完整；不会生成同名测试包替代')
  return { mode, version, code, artifactName: mode === 'release' ? 'easy-pro-apk' : 'easy-pro-debug-apk',
    fileName: mode === 'release' ? 'easy-pro.apk' : 'easy-pro-debug-test.apk' }
}

export function renderAndroidConfig(xml, { version, code }, pagesUrl) {
  if (code !== versionCodeFor(version)) throw new Error('安卓版本号不一致')
  const parsed = new URL(pagesUrl)
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash ||
      !pagesUrl.endsWith('/') || /[\s"'<> &\\]/.test(pagesUrl)) throw new Error('安卓 Pages 地址无效')
  for (const token of ['__ANDROID_VERSION__', '__ANDROID_VERSION_CODE__', '__PAGES_URL__'])
    if (!xml.includes(token)) throw new Error('安卓配置模板缺少 ' + token)
  return xml.replaceAll('__ANDROID_VERSION__', version).replaceAll('__ANDROID_VERSION_CODE__', String(code))
    .replaceAll('__PAGES_URL__', pagesUrl)
}

export function verifyBadging(text, { version, code }) {
  if (code !== versionCodeFor(version)) throw new Error('安卓版本号不一致')
  const packageLine = text.split(/\r?\n/).find(line => line.startsWith('package:'))
  const attrs = new Map(Array.from((packageLine || '').matchAll(/(\w+)='([^']*)'/g), ([,key,value]) => [key,value]))
  if (attrs.get('name') !== packageName || attrs.get('versionName') !== version || attrs.get('versionCode') !== String(code))
    throw new Error('APK 内包名、版本名或 versionCode 与构建请求不符')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const command = process.argv[2]
  try {
    if (command === 'policy') {
      const p = resolveBuildPolicy({ version, eventName: process.env.GITHUB_EVENT_NAME, refType: process.env.GITHUB_REF_TYPE,
        refName: process.env.GITHUB_REF_NAME, requestedMode: process.env.REQUESTED_MODE, credentials: process.env })
      console.log(['mode=' + p.mode, 'version=' + p.version, 'code=' + p.code, 'artifact_name=' + p.artifactName, 'file_name=' + p.fileName].join('\n'))
    } else if (command === 'render') {
      const [, , , template, output, url] = process.argv
      writeFileSync(output, renderAndroidConfig(readFileSync(template, 'utf8'), { version, code: versionCodeFor(version) }, url))
    } else if (command === 'verify') {
      verifyBadging(readFileSync(process.argv[3], 'utf8'), { version, code: versionCodeFor(version) })
      console.log('APK identity verified: ' + version)
    } else throw new Error('未知命令')
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
