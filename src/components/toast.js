const DURATION = 1600
const FADE_MS = 200

let node = null
let timer = 0

/** 保存成功后的轻提示：浮在页面底部、不拦截点击（pointer-events: none），1.6 秒后自己淡出。 */
export function showToast(message) {
  if (typeof document === 'undefined' || !message) return
  clearTimeout(timer)
  node?.remove()
  const element = document.createElement('div')
  element.className = 'toast'
  element.setAttribute('role', 'status')
  element.textContent = message
  document.body.appendChild(element)
  node = element
  timer = setTimeout(() => {
    element.classList.add('is-leaving')
    setTimeout(() => {
      element.remove()
      if (node === element) node = null
    }, FADE_MS)
  }, DURATION)
}
