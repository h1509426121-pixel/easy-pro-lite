import { makeMovement, withMovement } from '../core/schema.js'

/**
 * 新增自定义动作：写进档案的 movements，并给云同步记一笔。
 * 动作自身没有时间戳，不记这一笔（touch('movement', id)）就不会按条上传。
 * 返回新建的动作；写入失败（存储已满等）返回 null，调用方不要再往下走。
 */
export function createCustomMovement({ document, name, commit, touch }) {
  const created = makeMovement(name)
  if (!created.name) return null
  if (!commit(withMovement(document, created))) return null
  touch?.('movement', created.id)
  return created
}
