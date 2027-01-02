import { useEffect, useState } from 'react'

// Visually hidden file inputs may remain focused or regain focus from the
// system picker. Keep pointer modality across that blur/refocus; only actual
// keyboard navigation/activation re-enables a keyboard focus ring.
export default function FilePickerLabel({ className, children }) {
  const [pointer, setPointer] = useState(false)
  useEffect(() => {
    const keyboard = event => {
      if (event.key === 'Tab' || event.key === 'Enter' || event.key === ' ') setPointer(false)
    }
    document.addEventListener('keydown', keyboard, true)
    return () => document.removeEventListener('keydown', keyboard, true)
  }, [])
  return <label className={className + ' file-focus-label'}
    data-pointer-focus={pointer ? 'true' : undefined}
    onPointerDownCapture={() => setPointer(true)}>
    {children}
  </label>
}
