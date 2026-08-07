'use client'

import { useParams } from 'next/navigation'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import Header from '@/components/header'
import { clearAuthSession, getAuthSession } from '@/lib/authStorage'
import { getRelayUrl, parseRelayMessage } from '@/lib/relay'
import { verifyEvent } from 'nostr-tools'
import { LoadingScreen, Spinner } from '@/components/ui/spinner'

export default function UserProfile() {
  const router = useRouter()
  const params = useParams()
  const id = Array.isArray(params?.id) ? params.id[0] : params?.id
  interface UserOrder {
    id: string
    type: string
    amount: number
    [key: string]: string | number | boolean | null | undefined // Adjust this to match the exact structure of your order data
  }

  const [userOrders, setUserOrders] = useState<UserOrder[]>([])
  const [relayStatus, setRelayStatus] = useState<'connecting' | 'connected' | 'error'>('connecting')

  useEffect(() => {
    const RELAY = getRelayUrl()
    if (!RELAY) {
      console.error('Relay URL is not defined')
      setRelayStatus('error')
      return
    }
    const socket = new WebSocket(RELAY)
  
    socket.onopen = () => {
      setRelayStatus('connected')
  
      // Enviamos un REQ simple a cualquier kind para testear respuesta
      const testSub = [
        'test-sub',
        {
          kinds: [1] // kind 1 = note (lo más común)
        }
      ]
      socket.send(JSON.stringify(['REQ', ...testSub]))
    }
    socket.onmessage = (msg) => {
      const data = parseRelayMessage(msg.data)
      if (data?.[0] === 'EVENT' && typeof data[2] === 'object' && data[2] !== null && verifyEvent(data[2] as Parameters<typeof verifyEvent>[0])) {
        const event = data[2]
        console.log('Received event:', event)
      }
    }
  
    socket.onerror = () => setRelayStatus('error')
  
    return () => socket.close()
  }, [])

  const [isReady, setIsReady] = useState(false)
  const [isCurrentUser, setIsCurrentUser] = useState(false)
  const [localData, setLocalData] = useState<{
    pubkey?: string
    npub?: string
  }>({})

  useEffect(() => {
    if (!id) return 
    const session = getAuthSession()
    const npub = session?.npub
    const pubkey = session?.publicKey

    const isSelf = npub === id
    setIsCurrentUser(isSelf)

    if (isSelf) {
      setLocalData({
        pubkey: pubkey ?? undefined,
        npub: npub ?? undefined,
      })
    } else {
      setLocalData({ npub: id })
    }

    setIsReady(true)
  }, [id])

  useEffect(() => {
    if (!isCurrentUser || !localData.pubkey) return
  
    const relay = getRelayUrl()
    if (!relay) return
    const socket = new WebSocket(relay)
  
    socket.onopen = () => {
      const filter = {
        kinds: [38383], // Kind de órdenes según Mostro
        authors: [localData.pubkey] // clave pública hex
      }
      socket.send(JSON.stringify(['REQ', 'user-orders-sub', filter]))
    }
  
    socket.onmessage = (msg) => {
      try {
        const data = parseRelayMessage(msg.data)
        if (data?.[0] === 'EVENT' && typeof data[2] === 'object' && data[2] !== null && verifyEvent(data[2] as Parameters<typeof verifyEvent>[0])) {
          const event = data[2] as Parameters<typeof verifyEvent>[0]
          const content = JSON.parse(event.content)
          setUserOrders(prev => [...prev, content])
        }
      } catch (e) {
        console.error('Error parsing order from relay:', e)
      }
    }
  
    return () => {
      socket.close()
    }
  }, [isCurrentUser, localData.pubkey])
  

  const handleLogout = () => {
    clearAuthSession()

    router.push('/') // redirigir al home
  }

  if (!isReady) {
    return <LoadingScreen label="Loading profile" />
  }

  return (
    <div className="min-w-screen min-h-screen bg-[#101010] text-white font-mono max-w-2xl mx-auto space-y-6 py-20">
      <Header />
      <div className="lg:w-1/3 mx-auto">
        <h1 className="text-3xl font-bold mb-8">Profile</h1>

        <div className="bg-neutral-900 border border-neutral-700 p-4 rounded space-y-2 mb-2">
          <p className="text-gray-400 text-sm">npub:</p>
          <p className="break-words text-blue-400 text-sm">{id}</p>
        </div>

        {isCurrentUser && (
          <>
            <div className="bg-neutral-900 border border-neutral-700 p-4 rounded space-y-2 mb-2">
              <p className="text-gray-400 text-sm">Public Key (hex):</p>
              <p className="break-words text-lime-400 text-sm">{localData.pubkey}</p>
            </div>

            <div className="bg-neutral-900 border border-neutral-700 p-4 rounded text-sm mt-8">
              <div className="flex items-center gap-2 text-lime-400">
                {relayStatus === 'connecting' && <Spinner label="Connecting to relay" />}
                <p>Relay Status: {relayStatus}</p>
              </div>
            </div>

            {isCurrentUser && userOrders.length > 0 && (
              <div className="mt-12 space-y-4">
                <h2 className="text-xl font-bold">My Orders from Mostro Relay</h2>
                {userOrders.map((order, i) => (
                  <div key={i} className="bg-neutral-900 border border-neutral-700 p-4 rounded text-sm">
                    <pre className="text-white whitespace-pre-wrap break-words">{JSON.stringify(order, null, 2)}</pre>
                  </div>
                ))}
              </div>
            )}

            <div className="mt-6 flex justify-center">
              <button
                onClick={handleLogout}
                className="hover:bg-red-500 hover:text-white border border-red-500 text-red-500 px-4 py-2 rounded font-bold w-full cursor-pointer"
              >
                Log Out
              </button>
            </div>
          </>
        )}

        {!isCurrentUser && (
          <div className="bg-neutral-900 border border-neutral-700 p-4 rounded space-y-2 mb-2">
            <p className="text-gray-400 text-sm">This is a public profile. You can follow this user.</p>
          </div>
        )}
      </div>
    </div>
  )
}
