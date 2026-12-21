import { useEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'

export function Dialog({ title, children, close, busy = false, kind = '' }: {
  title: string; children: ReactNode; close: () => void; busy?: boolean; kind?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const element = ref.current
    element?.showModal()
    return () => { if (element?.open) element.close() }
  }, [])

  return <dialog ref={ref} className={`dialog ${kind}`} aria-label={title}
    onCancel={(event) => { event.preventDefault(); if (!busy) close() }}
    onClick={(event) => { if (event.target === ref.current && !busy) close() }}>
    <div className="dialog-inner">
      <header className="dialog-header"><h2>{title}</h2>
        <button className="icon-button subtle" aria-label="关闭弹窗" onClick={close} disabled={busy}><X size={21} /></button>
      </header>
      {children}
    </div>
  </dialog>
}
