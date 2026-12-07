'use client'

import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import LoginForm from '@/components/login-form'

interface AuthModalProps {
  open: boolean
  onClose: () => void
  onAuthenticated: (npub: string) => void
}

export default function AuthModal({ open, onClose, onAuthenticated }: AuthModalProps) {
  useEffect(() => {
    if (!open) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose, open])

  if (!open) return null

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Sign in with Alby"
        className="relative max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl border border-neutral-700 bg-[#151515] p-5 text-white shadow-2xl sm:p-8"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <Button type="button" variant="ghost" size="icon" aria-label="Close" onClick={onClose} className="absolute right-3 top-3 cursor-pointer text-neutral-400 hover:text-white">
          <X className="size-5" />
        </Button>
        <div className="pt-6"><LoginForm onAuthenticated={onAuthenticated} /></div>
      </div>
    </div>,
    document.body
  )
}
