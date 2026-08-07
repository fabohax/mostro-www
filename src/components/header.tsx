'use client'

import { useEffect, useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { getAuthSession } from '@/lib/authStorage'
import {
  getOrderNotifications,
  markOrderNotificationsRead,
  ORDER_NOTIFICATIONS_UPDATED,
  type OrderNotification,
} from '@/lib/orderNotifications'
import { Bell } from 'lucide-react'

export default function Header() {
  const [npub, setNpub] = useState<string | null>(null)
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

  const unread = notifications.filter((notification) => !notification.read)
  const latestUnread = unread[0]
  const notificationClass = latestUnread?.type === 'rejected'
    ? 'border-red-700 bg-red-950/80 text-red-200 hover:bg-red-900/80'
    : latestUnread?.type === 'action-required'
      ? 'border-amber-700 bg-amber-950/80 text-amber-200 hover:bg-amber-900/80'
      : 'border-lime-700 bg-lime-950/80 text-lime-200 hover:bg-lime-900/80'

  const notificationLabel = latestUnread && (
    <Button
      type="button"
      variant="outline"
      onClick={markOrderNotificationsRead}
      title={latestUnread.message}
      className={`h-8 gap-2 px-3 text-xs font-bold ${notificationClass}`}
    >
      <Bell className="size-3.5" />
      <span className="hidden sm:inline">ORDER UPDATE</span>
      <span className="rounded-full bg-current/15 px-1.5 py-0.5">{unread.length}</span>
    </Button>
  )

  return (
    <header className="fixed top-0 left-0 right-0 z-50 flex items-center justify-between border-b border-neutral-900 bg-black/85 p-4 text-white backdrop-blur-md">
      {/* Logo */}
      <div className="flex items-center">
        <Link href="/">
          <Image
            src="/mostro-iso.png"
            alt="Mostro Logo"
            width={91}
            height={27}
          />
        </Link>
      </div>

      {/* Conditional button or npub */}
      <div className="flex items-center gap-2">
        {latestUnread?.orderId ? (
          <Link href={`/order/${encodeURIComponent(latestUnread.orderId)}`} onClick={markOrderNotificationsRead}>
            {notificationLabel}
          </Link>
        ) : notificationLabel}

        {npub ? (
          <Link href={`/u/${npub}`}>
            <Button className="border-lime-500 bg-transparent text-lime-300 hover:text-white hover:border-white cursor-pointer">
              {npub.slice(0, 8)}…{npub.slice(-4)}
            </Button>
          </Link>
        ) : (
          <Link href="/auth">
            <Button className="px-4 h-8 bg-lime-500 text-black font-bold rounded-sm hover:bg-lime-600 cursor-pointer">
              GET IN
            </Button>
          </Link>
        )}
      </div>
    </header>
  )
}
