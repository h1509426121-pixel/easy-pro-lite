import { parseBackup, summarize } from './schema.js'

// 文件读取异步：确认必须仍对应用户最后一次选择，迟到的成功和错误均不得覆盖它。
export function createBackupSelection(show, showError) {
  let generation = 0
  let current = null
  const invalidate = () => { generation++; current = null }
  const clear = () => { invalidate(); show(null); showError('') }
  const read = async file => {
    clear()
    const mine = generation
    try {
      const text = await file.text()
      if (mine !== generation) return
      current = { name: file.name, text, summary: summarize(parseBackup(text)) }
      show(current)
    } catch (error) {
      if (mine === generation) showError(error.message || '无法读取此备份')
    }
  }
  return { invalidate, clear, read, isCurrent: p => current !== null && current === p }
}
