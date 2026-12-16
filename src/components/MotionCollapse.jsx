import { useEffect, useState } from 'react'

/** 局部折叠：只在打开或退场时渲染内容；关闭当下即禁止交互。 */
export default function MotionCollapse({ open, children }) {
  const [retained, setRetained] = useState(open)
  useEffect(() => {
    if (open) {
      setRetained(true)
      return
    }
    if (!retained) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setRetained(false)
      return
    }
    const timer = setTimeout(() => setRetained(false), 220)
    return () => clearTimeout(timer)
  }, [open, retained])
  return (
    <div className="motion-collapse" data-open={open} inert={!open} aria-hidden={!open}>
      <div className="motion-collapse-inner">{(open || retained) && children}</div>
    </div>
  )
}
