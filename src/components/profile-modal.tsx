'use client'

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { UserOpenOrders } from '@/components/currentOrders'
import { Spinner } from '@/components/ui/spinner'
import { clearAuthSession } from '@/lib/authStorage'
import { getRelayUrl } from '@/lib/relay'

interface ProfileModalProps {
  npub: string
  open: boolean
  onClose: () => void
  onLogout: () => void
}

export default function ProfileModal({ npub, open, onClose, onLogout }: ProfileModalProps) {
  const [relayStatus, setRelayStatus] = useState<'connecting' | 'connected' | 'error'>('connecting')

  useEffect(() => {
    if (!open) return

    const relay = getRelayUrl()
    if (!relay) {
      setRelayStatus('error')
      return
    }

    setRelayStatus('connecting')
    const socket = new WebSocket(relay)
    socket.onopen = () => setRelayStatus('connected')
    socket.onerror = () => setRelayStatus('error')

    return () => socket.close()
  }, [open])

  useEffect(() => {
    if (!open) return

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }

    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', handleKeyDown)

    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [onClose, open])

  if (!open) return null

  const handleLogout = () => {
    clearAuthSession()
    onLogout()
    onClose()
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-black/75 p-4 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        aria-labelledby="profile-modal-title"
        aria-modal="true"
        role="dialog"
        className="relative max-h-[calc(100vh-2rem)] w-full max-w-2xl overflow-y-auto rounded border border-neutral-700 bg-[#101010] p-5 font-mono text-white shadow-2xl sm:p-6"
      >
        <div className="mb-6 flex items-center justify-between gap-4">
          <h2 id="profile-modal-title" className="text-2xl font-bold">Profile</h2>
          <button
            type="button"
            aria-label="Close profile"
            onClick={onClose}
            className="rounded p-1 text-neutral-400 transition-colors hover:bg-neutral-800 hover:text-white cursor-pointer"
          >
            <X className="size-5" />
          </button>
        </div>

        <div className="mb-2 space-y-2 rounded border border-neutral-700 bg-neutral-900 p-4">
          <p className="text-sm text-gray-400">npub:</p>
          <p className="break-words text-sm text-blue-400">{npub}</p>
        </div>

        <div className="mt-6 rounded border border-neutral-700 bg-neutral-900 p-4 text-sm">
          <div className="flex items-center gap-2 text-lime-400">
            {relayStatus === 'connecting' && <Spinner label="Connecting to relay" />}
            <p>Relay Status: {relayStatus}</p>
          </div>
        </div>

        <div className="mt-8">
          <UserOpenOrders />
        </div>

        <button
          type="button"
          onClick={handleLogout}
          className="mt-6 w-full rounded border border-red-500 px-4 py-2 font-bold text-red-500 hover:bg-red-500 hover:text-white cursor-pointer"
        >
          Log Out
        </button>
      </section>
    </div>,
    document.body,
  )
}
