'use client'

import { useEffect, useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { getAuthSession } from '@/lib/authStorage'
import {
  addOrderNotification,
  getOrderNotifications,
  hasOrderNotification,
  ORDER_NOTIFICATIONS_UPDATED,
  type OrderNotification,
} from '@/lib/orderNotifications'
import { getRelayUrls, parseRelayMessage } from '@/lib/relay'
import { verifyEvent } from 'nostr-tools'
import { Bell } from 'lucide-react'
import ProfileModal from '@/components/profile-modal'
import AuthModal from '@/components/auth-modal'

interface PublicOrderEvent {
  id: string
  kind: number
  tags: string[][]
  created_at: number
  pubkey: string
  content: string
  sig: string
}

function getOrderTag(event: PublicOrderEvent, name: string): string | undefined {
  return event.tags.find((tag) => tag[0] === name)?.[1]
}

export default function Header() {
  const [npub, setNpub] = useState<string | null>(null)
  const [isProfileOpen, setIsProfileOpen] = useState(false)
  const [isAuthOpen, setIsAuthOpen] = useState(false)
  const [notifications, setNotifications] = useState<OrderNotification[]>([])

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const storedNpub = getAuthSession()?.npub
      if (storedNpub) setNpub(storedNpub)
      setNotifications(getOrderNotifications())
    }
  }, [])

  useEffect(() => {
    const updateNotifications = () => setNotifications(getOrderNotifications())
    window.addEventListener(ORDER_NOTIFICATIONS_UPDATED, updateNotifications)
    return () => window.removeEventListener(ORDER_NOTIFICATIONS_UPDATED, updateNotifications)
  }, [])

  const trackedOrderIds = Array.from(new Set(
    notifications
      .filter((notification) => notification.orderId && notification.type === 'confirmed')
      .map((notification) => notification.orderId as string)
  ))
  const trackedOrderKey = trackedOrderIds.join(',')

  useEffect(() => {
    if (!trackedOrderKey) return

    const orderIds = trackedOrderKey.split(',')
    const sockets = getRelayUrls().map((relay, index) => {
      const socket = new WebSocket(relay)
      const subscriptionId = `my-order-status-${index}`

      socket.onopen = () => socket.send(JSON.stringify([
        'REQ',
        subscriptionId,
        { kinds: [38383], '#d': orderIds },
      ]))

      socket.onmessage = (message) => {
        const data = parseRelayMessage(message.data)
        const event = data?.[2] as PublicOrderEvent | undefined
        if (
          data?.[0] !== 'EVENT' ||
          data[1] !== subscriptionId ||
          event?.kind !== 38383 ||
          !verifyEvent(event)
        ) return

        const orderId = getOrderTag(event, 'd')
        if (!orderId || !orderIds.includes(orderId) || getOrderTag(event, 's') !== 'active') return
        if (hasOrderNotification(orderId, 'accepted')) return

        addOrderNotification({
          orderId,
          type: 'accepted',
          message: 'Someone accepted your order',
        })
      }

      return socket
    })

    return () => sockets.forEach((socket) => socket.close())
  }, [trackedOrderKey])

  const latestNotification = notifications[0]
  const notificationClass = latestNotification?.type === 'rejected'
    ? 'border-red-700 bg-red-950/80 text-red-200 hover:bg-red-900/80'
    : latestNotification?.type === 'action-required'
      ? 'border-amber-700 bg-amber-950/80 text-amber-200 hover:bg-amber-900/80'
      : 'border-lime-700 bg-lime-950/80 text-lime-200 hover:bg-lime-900/80'

  const notificationLabel = latestNotification?.type === 'accepted'
    ? 'ORDER ACCEPTED'
    : latestNotification?.type === 'confirmed'
      ? 'ORDER CREATED'
      : latestNotification?.type === 'rejected'
        ? 'ORDER REJECTED'
        : 'ACTION REQUIRED'

  const notificationButton = latestNotification && (
    <Button
      type="button"
      variant="outline"
      title={latestNotification.message}
      className={`h-8 shrink-0 gap-1.5 px-2 text-xs font-bold hover:text-white cursor-pointer sm:gap-2 sm:px-3 ${notificationClass}`}
    >
      <Bell className="size-3.5" />
      <span className="hidden sm:inline">{notificationLabel}</span>
      <span className="rounded-full bg-current/15 px-1.5 py-0.5">{notifications.length}</span>
    </Button>
  )

  return (
    <header className="fixed inset-x-0 top-0 z-50 flex h-16 items-center justify-between gap-2 border-b border-neutral-900 bg-black/85 px-3 text-white backdrop-blur-md sm:px-4">
      {/* Logo */}
      <div className="flex min-w-0 items-center">
        <Link href="/" className="shrink-0">
          <Image
            src="/mostro-iso.png"
            alt="Mostro Logo"
            width={91}
            height={27}
            style={{ height: 'auto' }}
            className="h-auto w-[72px] sm:w-[91px]"
          />
        </Link>
      </div>

      {/* Conditional button or npub */}
      <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
        {latestNotification?.orderId ? (
          <Link href={`/order/${encodeURIComponent(latestNotification.orderId)}`}>
            {notificationButton}
          </Link>
        ) : notificationButton}

        {npub ? (
          <Button
            type="button"
            onClick={() => setIsProfileOpen(true)}
            className="h-8 max-w-32 border-lime-500 bg-transparent px-2 text-xs text-lime-300 hover:border-white hover:text-white sm:max-w-none sm:px-4 sm:text-sm cursor-pointer"
          >
              <span className="sm:hidden">{npub.slice(0, 5)}…{npub.slice(-3)}</span>
              <span className="hidden sm:inline">{npub.slice(0, 8)}…{npub.slice(-4)}</span>
          </Button>
        ) : (
            <Button onClick={() => setIsAuthOpen(true)} className="px-4 h-8 bg-lime-500 text-black font-bold rounded-sm hover:bg-lime-600 cursor-pointer">
              Sign in
            </Button>
        )}
      </div>

      {npub && (
        <ProfileModal
          npub={npub}
          open={isProfileOpen}
          onClose={() => setIsProfileOpen(false)}
          onLogout={() => setNpub(null)}
        />
      )}
      <AuthModal
        open={isAuthOpen}
        onClose={() => setIsAuthOpen(false)}
        onAuthenticated={(authenticatedNpub) => {
          setNpub(authenticatedNpub)
          setIsAuthOpen(false)
        }}
      />
    </header>
  )
}
