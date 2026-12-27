// 构建收尾：扫描 dist/ 写出 manifest-ota.json —— 安卓壳靠它做「本地秒开 + 后台原子热更新」。
// 清单逐个文件记 SHA-256，壳把新版本全部下载并校验通过才允许切换；version 是全部「路径 + 摘要」聚合出来的指纹，
// 任一文件变了它就变，壳据此判断线上有没有新版本。

import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const MANIFEST_NAME = 'manifest-ota.json'

const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex')

/** dist 下要进清单的产出（清单自身除外），按相对路径排序：同一份产物每次算出的 version 一样。 */
export function listBuildFiles(dir) {
  const files = []
  const walk = (current, prefix) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) walk(join(current, entry.name), relative)
      else if (relative !== MANIFEST_NAME) files.push(relative)
    }
  }
  walk(dir, '')
  return files.sort()
}

/** 聚合版本：把「路径:摘要」按路径排序拼起来再取 SHA-256 前 16 位。 */
export function aggregateVersion(files) {
  const text = Object.keys(files)
    .sort()
    .map((path) => `${path}:${files[path]}`)
    .join('\n')
  return sha256(Buffer.from(text, 'utf8')).slice(0, 16)
}

/** 读 dist 下每个文件的 SHA-256，组成清单对象；builtAt 由调用方给（构建时刻，壳用它挡旧包）。 */
export function buildManifest(dir, builtAt = Date.now(), appVersion = '') {
  const files = {}
  for (const relative of listBuildFiles(dir)) files[relative] = sha256(readFileSync(join(dir, relative)))
  return { schema: 1, version: aggregateVersion(files), builtAt, ...(appVersion ? { appVersion } : {}), files }
}

// Bind the running HTML (including its hashed asset references) to its
// own immutable local snapshot. Never fetch a remote/cache-racing manifest.
// Hash before embedding to avoid a self-referential digest. The final OTA
// manifest then hashes the exact HTML containing this deterministic marker.
export function embedUpgradeBuildId(dir) {
  const path=join(dir,'index.html')
  const raw=readFileSync(path,'utf8').replace(/\n? *<meta name="easy-pro-upgrade-build" content="[0-9a-f]{16}" \/>/g,'')
  if((raw.match(/<head>/g)||[]).length!==1)throw new Error('Build HTML head missing or ambiguous')
  writeFileSync(path,raw)
  const identity=buildManifest(dir,0).version
  writeFileSync(path,raw.replace('<head>',`<head>\n    <meta name="easy-pro-upgrade-build" content="${identity}" />`))
  return identity
}

/** 写出 dist/manifest-ota.json，返回清单对象。 */
export function writeOtaManifest(dir, builtAt = Date.now(), appVersion = '') {
  const manifest = buildManifest(dir, builtAt, appVersion)
  writeFileSync(join(dir, MANIFEST_NAME), `${JSON.stringify(manifest, null, 2)}\n`)
  return manifest
}
