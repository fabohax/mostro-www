'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Spinner } from '@/components/ui/spinner';
import { getRelayUrl, parseRelayMessage } from '@/lib/relay';
import { nip19, verifyEvent } from 'nostr-tools';

const MOSTRO_ORDER_KIND = 38383;
const DEFAULT_MOSTRO_PUBKEY = '82fa8cb978b43c79b2156585bac2c011176a21d2aead6d9f7c575c005be88390';
const ORDER_LOOKBACK_SECONDS = 7 * 24 * 60 * 60;

interface MostroOrderEvent {
  id: string;
  kind: number;
  content: string;
  tags: string[][];
  created_at: number;
  pubkey: string;
  sig: string;
}

interface AvailableOrder {
  event: MostroOrderEvent;
  orderId: string;
  type: 'buy' | 'sell';
  currency: string;
  amount: string;
  fiatAmount: string;
  paymentMethods: string[];
  premium: string;
}

function getTag(event: MostroOrderEvent, name: string): string[] | undefined {
  return event.tags.find((tag) => tag[0] === name)?.slice(1);
}

function getMostroPubkey(): string {
  const configured = process.env.NEXT_PUBLIC_MOSTRO_PUBKEY?.trim();
  if (!configured) return DEFAULT_MOSTRO_PUBKEY;
  if (/^[0-9a-f]{64}$/i.test(configured)) return configured.toLowerCase();

  try {
    const decoded = nip19.decode(configured);
    return decoded.type === 'npub' && typeof decoded.data === 'string'
      ? decoded.data
      : DEFAULT_MOSTRO_PUBKEY;
  } catch {
    return DEFAULT_MOSTRO_PUBKEY;
  }
}

function isNewer(next: MostroOrderEvent, current?: MostroOrderEvent): boolean {
  return !current || next.created_at > current.created_at ||
    (next.created_at === current.created_at && next.id > current.id);
}

function toAvailableOrder(event: MostroOrderEvent): AvailableOrder | null {
  const orderId = getTag(event, 'd')?.[0];
  const type = getTag(event, 'k')?.[0];
  const status = getTag(event, 's')?.[0];
  const currency = getTag(event, 'f')?.[0];
  const expiresAt = Number(getTag(event, 'expires_at')?.[0]);

  if (!orderId || (type !== 'buy' && type !== 'sell') || status !== 'pending' || !currency) return null;
  if (Number.isFinite(expiresAt) && expiresAt > 0 && expiresAt <= Date.now() / 1000) return null;

  const amount = getTag(event, 'amt')?.[0] ?? '0';
  const fiatAmounts = getTag(event, 'fa') ?? [];

  return {
    event,
    orderId,
    type,
    currency,
    amount: amount === '0' ? 'Market' : `${Number(amount).toLocaleString()} sats`,
    fiatAmount: fiatAmounts.length > 1 ? `${fiatAmounts[0]}–${fiatAmounts[1]}` : (fiatAmounts[0] ?? '—'),
    paymentMethods: getTag(event, 'pm') ?? [],
    premium: getTag(event, 'premium')?.[0] ?? '0',
  };
}

export default function CurrentOrders() {
  const [orders, setOrders] = useState<AvailableOrder[]>([]);
  const [relayStatus, setRelayStatus] = useState<'connecting' | 'loading' | 'ready' | 'error'>('connecting');
  const latestByOrder = useRef(new Map<string, MostroOrderEvent>());

  useEffect(() => {
    const RELAY = getRelayUrl();

    if (!RELAY) {
      console.error('Relay URL is not defined');
      setRelayStatus('error');
      return;
    }

    const socket = new WebSocket(RELAY);
    const mostroPubkey = getMostroPubkey();

    const updateOrders = (relayOrder: MostroOrderEvent) => {
      const orderId = getTag(relayOrder, 'd')?.[0];
      if (!orderId || !isNewer(relayOrder, latestByOrder.current.get(orderId))) return;

      latestByOrder.current.set(orderId, relayOrder);
      setOrders(
        Array.from(latestByOrder.current.values())
          .map(toAvailableOrder)
          .filter((order): order is AvailableOrder => order !== null)
          .sort((a, b) => b.event.created_at - a.event.created_at)
      );
    };

    socket.onopen = () => {
      setRelayStatus('loading');

      const req = [
        'REQ',
        'mostro-orders',
        {
          kinds: [MOSTRO_ORDER_KIND],
          authors: [mostroPubkey],
          '#z': ['order'],
          since: Math.floor(Date.now() / 1000) - ORDER_LOOKBACK_SECONDS,
          limit: 200,
        }
      ];

      socket.send(JSON.stringify(req));
    };

    socket.onmessage = (event) => {
      try {
        const data = parseRelayMessage(event.data);
        if (data?.[0] === 'EOSE' && data[1] === 'mostro-orders') {
          setRelayStatus('ready');
          return;
        }

        const relayOrder = data?.[2] as MostroOrderEvent | undefined;
        if (
          data?.[0] === 'EVENT' &&
          data[1] === 'mostro-orders' &&
          relayOrder?.kind === MOSTRO_ORDER_KIND &&
          relayOrder.pubkey === mostroPubkey &&
          verifyEvent(relayOrder)
        ) {
          updateOrders(relayOrder);
        }
      } catch (error) {
        console.error('[Relay] Error parsing:', error);
      }
    };

    socket.onerror = (err) => {
      console.error('[Relay] Connection error ❌', err);
      setRelayStatus('error');
    };

    socket.onclose = () => {
      setRelayStatus((status) => status === 'connecting' || status === 'loading' ? 'error' : status);
    };

    return () => socket.close();
  }, []);

  return (
    <div className="p-6 max-w-4xl mx-auto text-white space-y-4">
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-xl font-bold">Available Mostro Orders</h2>
        {relayStatus === 'ready' && <span className="text-xs text-lime-400">Live</span>}
      </div>

      {(relayStatus === 'connecting' || relayStatus === 'loading') && (
        <div className="flex items-center justify-center gap-3 py-12 text-sm text-neutral-400">
          <Spinner label="Loading live orders" />
          <span>Loading live orders…</span>
        </div>
      )}

      {relayStatus === 'error' && (
        <p className="text-red-400">Unable to load live orders.</p>
      )}

      {orders.length === 0 && relayStatus === 'ready' && (
        <p className="text-gray-400">No available Mostro orders right now.</p>
      )}

      {orders.map((order) => (
        <Card key={order.orderId} className="gap-4 bg-neutral-900 border border-neutral-700 py-4">
          <CardContent className="space-y-4 px-4 text-sm font-mono text-white">
            <div className="flex items-center justify-between gap-4">
              <span className={order.type === 'sell' ? 'font-bold text-orange-400' : 'font-bold text-lime-400'}>
                {order.type.toUpperCase()} BTC
              </span>
              <span className="text-xs text-neutral-400">{new Date(order.event.created_at * 1000).toLocaleString()}</span>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><p className="text-neutral-500">Bitcoin</p><p>{order.amount}</p></div>
              <div><p className="text-neutral-500">Fiat</p><p>{order.fiatAmount} {order.currency}</p></div>
              <div><p className="text-neutral-500">Premium</p><p>{order.premium}%</p></div>
              <div><p className="text-neutral-500">Payment</p><p>{order.paymentMethods.join(', ') || '—'}</p></div>
            </div>
            <Link href={`/order/${encodeURIComponent(order.orderId)}`} className="block rounded-md bg-lime-500 px-4 py-2 text-center font-bold text-black hover:bg-lime-400">
              View order
            </Link>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
