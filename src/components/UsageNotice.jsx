import { useEffect, useRef } from 'react'

/** A DOM mount alone is not disclosure: require the whole paragraph to be on-screen. */
export function usageNoticeCanBeSeen(node, doc, win, entry) {
  if (!node?.isConnected || doc?.visibilityState !== 'visible' || !win) return false
  if (node.closest?.('[inert],[hidden],[aria-hidden="true"]')) return false
  if (entry && (!entry.isIntersecting || entry.intersectionRatio < 0.99)) return false
  const rect = node.getBoundingClientRect()
  const viewport = win.visualViewport
  const width = viewport?.width || doc.documentElement?.clientWidth || win.innerWidth
  const height = viewport?.height || doc.documentElement?.clientHeight || win.innerHeight
  const left = viewport?.offsetLeft || 0
  const top = viewport?.offsetTop || 0
  if (!(rect.width > 0 && rect.height > 0 && rect.left >= left - 1 && rect.top >= top - 1
    && rect.right <= left + width + 1 && rect.bottom <= top + height + 1)) return false
  for (let element = node; element; element = element.parentElement) {
    const style = win.getComputedStyle(element)
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse'
        || style.opacity === '0') return false
  }
  return true
}

/** One unobtrusive notice, never a prompt or extra step. A caller chooses when to initialize. */
export default function UsageNotice({ onShown, active = true, id, compact = false }) {
  const ref = useRef(null)
  const callback = useRef(onShown)
  callback.current = onShown
  useEffect(() => {
    const node = ref.current
    if (!node || !active || typeof onShown !== 'function') return
    let disposed = false, shown = false, entry, frame, settleTimer
    const check = () => {
      if (disposed || shown || !entry || !usageNoticeCanBeSeen(node, document, window, entry)) return
      shown = true
      node.dataset.usageNoticeVisible = 'true'
      try { callback.current?.() } catch { /* analytics never interrupts the existing flow */ }
    }
    const schedule = () => {
      cancelAnimationFrame(frame)
      // The intersection callback is asynchronous. Wait another frame to let the
      // actual inline copy paint; a short settle check covers drawer transitions.
      frame = requestAnimationFrame(check)
      clearTimeout(settleTimer)
      settleTimer = setTimeout(check, 350)
    }
    if (typeof IntersectionObserver !== 'function') return
    const observer = new IntersectionObserver(records => {
      entry = records.find(record => record.target === node)
      if (entry) schedule()
    }, { threshold: [0, 0.99, 1] })
    observer.observe(node)
    document.addEventListener('visibilitychange', schedule)
    return () => {
      disposed = true
      observer.disconnect()
      cancelAnimationFrame(frame)
      clearTimeout(settleTimer)
      document.removeEventListener('visibilitychange', schedule)
    }
  }, [active, Boolean(onShown)])
  return <p id={id} ref={ref} className={compact ? 'list-title' : 't-sub'}>{compact ? '每周发送使用及报错统计' : '默认每周向维护者发送本设备的使用次数、耗时和报错汇总，不含训练、昵称或身体数据。'}</p>
}
