'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { nip19, verifyEvent, type Event as NostrEvent } from 'nostr-tools'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { clearAuthSession, saveAuthSession } from '@/lib/authStorage'
import { getRelayUrl } from '@/lib/relay'

declare global {
  interface Window {
    nostr?: {
      getPublicKey: () => Promise<string>
      signEvent: (event: Omit<NostrEvent, 'id' | 'sig'>) => Promise<NostrEvent>
    }
  }
}

interface LoginFormProps {
  onAuthenticated?: (npub: string) => void
}

function makeChallenge(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export default function LoginForm({ onAuthenticated }: LoginFormProps) {
  const [error, setError] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const router = useRouter()

  const handleLogin = async () => {
    setError('')
    const signer = window.nostr
    if (!signer) {
      setError('Alby was not detected. Install or unlock the Alby extension, then try again.')
      return
    }

    setIsLoading(true)
    try {
      const publicKey = await signer.getPublicKey()
      if (!/^[0-9a-f]{64}$/i.test(publicKey)) throw new Error('Alby returned an invalid public key.')

      const challenge = makeChallenge()
      const relay = getRelayUrl()
      if (!relay) throw new Error('The configured Nostr relay is unavailable.')
      const signedEvent = await signer.signEvent({
        kind: 22242,
        created_at: Math.floor(Date.now() / 1000),
        tags: [['challenge', challenge], ['relay', relay]],
        content: 'Sign in to Mostro',
        pubkey: publicKey,
      })
      const hasChallenge = signedEvent.tags.some((tag) => tag[0] === 'challenge' && tag[1] === challenge)
      if (signedEvent.pubkey !== publicKey || signedEvent.kind !== 22242 || !hasChallenge || !verifyEvent(signedEvent)) {
        throw new Error('Alby did not return a valid sign-in signature. Please try again.')
      }

      const npub = nip19.npubEncode(publicKey)
      clearAuthSession()
      saveAuthSession({ publicKey, npub })
      onAuthenticated?.(npub)
      if (!onAuthenticated) router.push('/')
    } catch (err) {
      console.error('Alby sign-in failed:', err)
      setError(err instanceof Error ? err.message : 'Could not sign in with Alby.')
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <div className="w-full space-y-5 text-center">
      <h2 className="text-xl font-bold sm:text-2xl">Sign in with Alby</h2>
      <p className="text-sm text-neutral-400">Alby keeps your private key in the extension and asks you to approve a sign-in signature.</p>
      {error && <p className="text-red-500" role="alert">{error}</p>}
      <Button className="w-full cursor-pointer bg-lime-500 text-black hover:bg-white" onClick={handleLogin} disabled={isLoading}>
        {isLoading ? <span className="flex items-center gap-2"><Spinner className="text-black" label="Signing in with Alby" /> Waiting for Alby…</span> : 'Connect Alby'}
      </Button>
      <p className="text-sm text-gray-500">Your private key and recovery phrase are never requested by Mostro.</p>
    </div>
  )
}
