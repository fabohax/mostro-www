'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import * as bip39 from 'bip39'
import { bytesToHex } from '@noble/hashes/utils'
import { getPublicKey } from '@noble/secp256k1'
import { nip19 } from 'nostr-tools'
import { clearAuthSession, saveAuthSession } from '@/lib/authStorage'
import { Spinner } from '@/components/ui/spinner'
import { toast } from 'sonner'

export default function RegisterForm() {
  const [mnemonic, setMnemonic] = useState('')
  const [privkey, setPrivkey] = useState('')
  const [npub, setNpub] = useState('')
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [isGenerating, setIsGenerating] = useState(false)
  const [isContinuing, setIsContinuing] = useState(false)

  const router = useRouter()

  const generateKey = async () => {
    setIsGenerating(true)
    setError('')
    try {
      const mnemonicPhrase = bip39.generateMnemonic()
      const seed = await bip39.mnemonicToSeed(mnemonicPhrase)
      const privateKeyBytes = seed.slice(0, 32)
      const privateKeyHex = bytesToHex(privateKeyBytes)
      const pubkeyBytes = getPublicKey(privateKeyHex, true).slice(1)
      const pubkeyHex = bytesToHex(pubkeyBytes)
      const npubFormat = nip19.npubEncode(pubkeyHex)

      setMnemonic(mnemonicPhrase)
      setPrivkey(privateKeyHex)
      setNpub(npubFormat)

      clearAuthSession()
      saveAuthSession({ privateKey: privateKeyHex, publicKey: pubkeyHex, npub: npubFormat })
    } catch (err) {
      console.error('Key generation error:', err)
      setError('Unable to generate a key. Please try again or check that browser storage is enabled.')
    } finally {
      setIsGenerating(false)
    }
  }

  const handleCopy = async () => {
    if (!mnemonic) return

    try {
      if (navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(mnemonic)
          setCopied(true)
          toast.success('Phrase Copied')
          setTimeout(() => setCopied(false), 2000)
          return
        } catch {
          // Fall back for browsers that expose the API but block clipboard writes.
        }
      }

      const textarea = document.createElement('textarea')
      textarea.value = mnemonic
      textarea.setAttribute('readonly', '')
      textarea.style.position = 'fixed'
      textarea.style.opacity = '0'
      document.body.appendChild(textarea)
      textarea.select()

      let copiedSuccessfully = false
      try {
        copiedSuccessfully = document.execCommand('copy')
      } finally {
        textarea.remove()
      }

      if (!copiedSuccessfully) {
        throw new Error('The browser rejected the copy command')
      }

      setCopied(true)
      toast.success('Phrase Copied')
      setTimeout(() => setCopied(false), 2000)
    } catch (err) {
      console.error('Clipboard error:', err)
      toast.error('Could not copy the phrase. Please select and copy it manually.')
    }
  }

 const handleLogin = async () => {
    try {
      if (!mnemonic || !privkey || !npub) {
        setError('You must generate and save your keys first.')
        return
      }
      setIsContinuing(true)
      router.push(`/`)
    } catch (err) {
      console.error(err)
      setError('Failed to login with provided mnemonic.')
      setIsContinuing(false)
    }
  }

  return (
    <div className="w-full">
      <Button type="button" disabled={isGenerating} className="w-full bg-lime-500 text-black hover:bg-white cursor-pointer sm:max-w-sm" onClick={generateKey}>
        {isGenerating ? <span className="flex items-center gap-2"><Spinner className="text-black" label="Generating key" /> Generating…</span> : 'Generate Key'}
      </Button>

      {error && <p className="mt-3 text-red-500" role="alert">{error}</p>}

      {privkey && (
        <>
          <div className="mx-auto mt-8 w-full max-w-xl space-y-2 rounded-xl border border-gray-500 bg-[#111] p-4 py-6 text-white sm:p-6 sm:py-8">
            <p className="font-semibold">Your Mnemonic is:</p>
            <p className="w-full break-words rounded-xl border border-gray-500 p-4 text-center text-base leading-7 sm:p-8 sm:text-xl">{mnemonic}</p>
            <Button onClick={handleCopy} variant="outline" className="w-full bg-white text-black border-white cursor-pointer">
              {copied ? '✓ Copied' : 'Copy Phrase'}
            </Button>
            <p className="text-xs italic text-gray-500">This phrase gives full access. Back it up safely.</p>

            <div className="mt-8">
              <p><strong>Nostr ID (npub):</strong></p>
              <p className="break-words text-sm my-4 border border-gray-500 rounded-sm p-2">{npub}</p>
              <p><strong>Private Key:</strong></p>
              <p className="break-words text-sm my-4 border border-gray-500 rounded-sm p-2">{privkey}</p>
            </div>
          </div>

          <div className="relative mt-4 pb-4">
            <Button disabled={isContinuing} onClick={handleLogin} className="h-auto min-h-9 w-full whitespace-normal bg-lime-500 py-2 font-bold text-black hover:bg-white cursor-pointer sm:max-w-sm">
              {isContinuing ? <span className="flex items-center gap-2"><Spinner className="text-black" label="Loading app" /> Loading…</span> : <>Mnemonic saved safely! Let&apos;s go!</>}
            </Button>
          </div>
        </>
      )}
    </div>
  )
}
