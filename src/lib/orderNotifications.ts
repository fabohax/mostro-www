import { getAuthSession } from '@/lib/authStorage';

export const ORDER_NOTIFICATIONS_UPDATED = 'mostro-order-notifications-updated';

const STORAGE_KEY_PREFIX = 'mostro-order-notifications';
const MAX_NOTIFICATIONS = 20;

function getStorageKey(): string | null {
  if (typeof window === 'undefined') return null;
  const npub = getAuthSession()?.npub;
  return npub ? `${STORAGE_KEY_PREFIX}:${npub}` : null;
}

export interface OrderNotification {
  id: string;
  orderId?: string;
  message: string;
  type: 'confirmed' | 'accepted' | 'rejected' | 'action-required';
  createdAt: number;
  read: boolean;
}

export function hasOrderNotification(orderId: string, type: OrderNotification['type']): boolean {
  return getOrderNotifications().some(
    (notification) => notification.orderId === orderId && notification.type === type
  );
}

export function getOrderNotifications(): OrderNotification[] {
  const storageKey = getStorageKey();
  if (!storageKey) return [];
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? '[]');
    return Array.isArray(parsed) ? parsed as OrderNotification[] : [];
  } catch {
    return [];
  }
}

export function addOrderNotification(notification: Omit<OrderNotification, 'id' | 'createdAt' | 'read'>): void {
  const storageKey = getStorageKey();
  if (!storageKey) return;
  const next: OrderNotification = {
    ...notification,
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    read: false,
  };
  sessionStorage.setItem(storageKey, JSON.stringify([next, ...getOrderNotifications()].slice(0, MAX_NOTIFICATIONS)));
  window.dispatchEvent(new CustomEvent(ORDER_NOTIFICATIONS_UPDATED));
}

export function markOrderNotificationsRead(): void {
  const storageKey = getStorageKey();
  if (!storageKey) return;
  const notifications = getOrderNotifications();
  if (!notifications.some((notification) => !notification.read)) return;
  sessionStorage.setItem(storageKey, JSON.stringify(
    notifications.map((notification) => ({ ...notification, read: true }))
  ));
  window.dispatchEvent(new CustomEvent(ORDER_NOTIFICATIONS_UPDATED));
}
