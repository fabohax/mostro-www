export const ORDER_NOTIFICATIONS_UPDATED = 'mostro-order-notifications-updated';

const STORAGE_KEY = 'mostro-order-notifications';
const MAX_NOTIFICATIONS = 20;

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
  if (typeof window === 'undefined') return [];
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed as OrderNotification[] : [];
  } catch {
    return [];
  }
}

export function addOrderNotification(notification: Omit<OrderNotification, 'id' | 'createdAt' | 'read'>): void {
  const next: OrderNotification = {
    ...notification,
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    read: false,
  };
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify([next, ...getOrderNotifications()].slice(0, MAX_NOTIFICATIONS)));
  window.dispatchEvent(new CustomEvent(ORDER_NOTIFICATIONS_UPDATED));
}

export function markOrderNotificationsRead(): void {
  const notifications = getOrderNotifications();
  if (!notifications.some((notification) => !notification.read)) return;
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(
    notifications.map((notification) => ({ ...notification, read: true }))
  ));
  window.dispatchEvent(new CustomEvent(ORDER_NOTIFICATIONS_UPDATED));
}
