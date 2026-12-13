import { useEffect, useId, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { IconButton } from '../../shared/ui/Controls'
import './loanLedger.css'

type Props = { title: string; busy: boolean; onClose: () => void; children: ReactNode }

export function LoanDialog({ title, busy, onClose, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const heading = useId()
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog ref={ref} aria-labelledby={heading} className="mm-loan-dialog"
    onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
    <header className="flex items-center justify-between gap-2 mb-4">
      <h2 id={heading} className="text-lg font-bold">{title}</h2>
      <IconButton type="button" label="Đóng" disabled={busy} onClick={onClose}><X size={18} /></IconButton>
    </header>
    {children}
  </dialog>
}
