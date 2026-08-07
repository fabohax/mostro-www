'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Header from '@/components/header';
import { Card, CardContent } from '@/components/ui/card';
import { getRelayUrl, parseRelayMessage } from '@/lib/relay';
import { verifyEvent } from 'nostr-tools';
import { Spinner } from '@/components/ui/spinner';

interface MostroOrderEvent {
  id: string;
  kind: number;
  content: string;
  tags: string[][];
  created_at: number;
  pubkey: string;
  sig: string;
}

const KNOWN_TAGS = new Set([
  'd', 'k', 'f', 's', 'amt', 'fa', 'pm', 'premium', 'rating', 'source',
  'network', 'layer', 'expires_at', 'expiration', 'y', 'z', 'name', 'g', 'bond',
]);

function getTag(event: MostroOrderEvent, name: string): string[] {
  return event.tags.find((tag) => tag[0] === name)?.slice(1) ?? [];
}

function formatDate(value?: string | number): string {
  const timestamp = Number(value);
  return Number.isFinite(timestamp) && timestamp > 0
    ? new Date(timestamp * 1000).toLocaleString()
    : '—';
}

function formatNumber(value?: string): string {
  const number = Number(value);
  return Number.isFinite(number) ? number.toLocaleString() : (value ?? '—');
}

function getRating(event: MostroOrderEvent): { rating: string; reviews: string; days: string } | null {
  const raw = getTag(event, 'rating')[0];
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as [string, { total_rating?: number; total_reviews?: number; days?: number }];
    const value = parsed[1];
    if (!value || typeof value !== 'object') return null;
    return {
      rating: value.total_rating?.toFixed(1) ?? '—',
      reviews: value.total_reviews?.toLocaleString() ?? '0',
      days: value.days?.toLocaleString() ?? '—',
    };
  } catch {
    return null;
  }
}

function DetailRow({ label, value, mono = false }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div className="grid gap-1 border-b border-neutral-800 py-3 last:border-0 sm:grid-cols-[10rem_1fr] sm:gap-6">
      <dt className="text-xs font-semibold uppercase tracking-wider text-neutral-500">{label}</dt>
      <dd className={`min-w-0 text-sm text-neutral-100 ${mono ? 'break-all font-mono' : ''}`}>{value}</dd>
    </div>
  );
}

function NextStep({ side, status }: { side?: string; status?: string }) {
  if (status !== 'active') return null;

  const isSeller = side === 'sell';
  return (
    <Card id="next-step" className="scroll-mt-24 border-lime-700 bg-lime-950/30 text-white shadow-lg shadow-lime-950/20">
      <CardContent className="p-5 sm:p-6">
        <p className="text-xs font-bold uppercase tracking-[0.2em] text-lime-400">Order accepted · Next step</p>
        <h2 className="mt-2 text-xl font-bold">
          {isSeller ? 'Escrow the bitcoin' : 'Pay the seller after escrow is confirmed'}
        </h2>
        <p className="mt-2 text-sm leading-6 text-neutral-300">
          {isSeller
            ? 'Open the private Mostro message for this trade and pay the Lightning hold invoice to lock the bitcoin in escrow before it expires.'
            : 'Do not send fiat yet. Continue only after Mostro confirms the bitcoin is locked and provides the payment instructions.'}
        </p>
      </CardContent>
    </Card>
  );
}

export default function OrderDetailsPage() {
  const params = useParams();
  const id = decodeURIComponent(Array.isArray(params?.id) ? params.id[0] : params?.id || '');
  const [order, setOrder] = useState<MostroOrderEvent | null>(null);
  const [loadState, setLoadState] = useState<'connecting' | 'loading' | 'empty' | 'error'>('connecting');

  useEffect(() => {
    if (!id || id.length > 128) return;

    console.log('Listening for order ID:', id);
    const RELAY = getRelayUrl();

    if (!RELAY) {
      console.error('Relay URL is not defined');
      return;
    }

    const socket = new WebSocket(RELAY);

    socket.onopen = () => {
      setLoadState('loading');
      console.log('Connected to relay, sending subscription for order');

      const req = [
        'REQ',
        'order-detail',
        {
          kinds: [38383],
          '#d': [id],
        },
      ];

      console.log('Sending subscription request with filters:', req[2]);
      socket.send(JSON.stringify(req));
    };

    socket.onmessage = (msg) => {
      const data = parseRelayMessage(msg.data);
      if (!data) return;
      const relayOrder = data[2] as MostroOrderEvent | undefined;

      if (data[0] === 'EVENT' && relayOrder?.kind === 38383 && verifyEvent(relayOrder)) {
        console.log('Matching event received:', data[2]);
        setOrder((current) => (
          !current || relayOrder.created_at > current.created_at ||
          (relayOrder.created_at === current.created_at && relayOrder.id > current.id)
            ? relayOrder
            : current
        ));
      } else if (data[0] === 'EOSE') {
        console.log('End of subscription event received');
        setLoadState((state) => state === 'loading' ? 'empty' : state);
      } else {
        console.warn('Unexpected message from relay:', data);
      }
    };

    socket.onerror = () => {
      console.error('WebSocket connection error');
      setLoadState('error');
    };

    return () => socket.close();
  }, [id]);

  const side = order ? getTag(order, 'k')[0] : undefined;
  const status = order ? getTag(order, 's')[0] : undefined;
  const currency = order ? getTag(order, 'f')[0] : undefined;
  const sats = order ? getTag(order, 'amt')[0] : undefined;
  const fiatAmounts = order ? getTag(order, 'fa') : [];
  const paymentMethods = order ? getTag(order, 'pm') : [];
  const premium = order ? getTag(order, 'premium')[0] : undefined;
  const rating = order ? getRating(order) : null;
  const expiresAt = order ? (getTag(order, 'expires_at')[0] || getTag(order, 'expiration')[0]) : undefined;
  const extraTags = order?.tags.filter((tag) => tag[0] && !KNOWN_TAGS.has(tag[0])) ?? [];

  return (
    <div className="min-h-screen bg-[#090a09] text-white font-mono">
      <Header />
      <main className="mx-auto w-full max-w-4xl px-4 pb-16 pt-28 sm:px-6 lg:px-8">
        <div className="mb-8">
          <p className="mb-2 text-xs font-bold uppercase tracking-[0.24em] text-lime-400">Mostro order</p>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Order details</h1>
          <p className="mt-2 break-all text-xs text-neutral-500">{id}</p>
        </div>

        {!order && loadState === 'empty' && (
          <div className="rounded-xl border border-neutral-800 bg-neutral-900/70 p-6 text-neutral-400">
            No matching order found. Please try again later.
          </div>
        )}

        {!order && (loadState === 'connecting' || loadState === 'loading') && (
          <div className="flex items-center gap-3 rounded-xl border border-neutral-800 bg-neutral-900/70 p-6 text-neutral-400">
            <Spinner label={loadState === 'connecting' ? 'Connecting to relay' : 'Loading order'} />
            <p>{loadState === 'connecting' ? 'Connecting to relay…' : 'Loading order…'}</p>
          </div>
        )}

        {!order && loadState === 'error' && (
          <p className="rounded-xl border border-red-900/70 bg-red-950/30 p-6 text-red-300">Unable to connect to the relay.</p>
        )}

        {order ? (
          <div className="space-y-5">
            <Card className="overflow-hidden border-neutral-700 bg-neutral-900 text-white shadow-2xl shadow-black/30">
              <CardContent className="p-0">
                <div className="grid gap-px bg-neutral-700 sm:grid-cols-3">
                  <div className="bg-neutral-900 p-5">
                    <p className="text-xs uppercase tracking-wider text-neutral-500">Side</p>
                    <p className={`mt-2 text-2xl font-black uppercase ${side === 'buy' ? 'text-lime-400' : 'text-orange-400'}`}>
                      {side ?? '—'}
                    </p>
                  </div>
                  <div className="bg-neutral-900 p-5">
                    <p className="text-xs uppercase tracking-wider text-neutral-500">Bitcoin amount</p>
                    <p className="mt-2 text-2xl font-black text-white">
                      {sats === '0' ? 'Market price' : `${formatNumber(sats)} sats`}
                    </p>
                  </div>
                  <div className="bg-neutral-900 p-5">
                    <p className="text-xs uppercase tracking-wider text-neutral-500">Fiat requested</p>
                    <p className="mt-2 text-2xl font-black text-white">
                      {fiatAmounts.length > 1
                        ? `${formatNumber(fiatAmounts[0])}–${formatNumber(fiatAmounts[1])}`
                        : formatNumber(fiatAmounts[0])} <span className="text-base text-neutral-400">{currency}</span>
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 border-t border-neutral-800 px-5 py-4">
                  <span className={`rounded-full border px-3 py-1 text-xs font-bold uppercase ${status === 'pending' ? 'border-lime-700 bg-lime-950/50 text-lime-300' : 'border-neutral-600 bg-neutral-800 text-neutral-300'}`}>
                    {status ?? 'unknown'}
                  </span>
                  <span className="text-sm text-neutral-400">
                    Premium: <strong className="text-white">{premium ?? '0'}%</strong>
                  </span>
                  {getTag(order, 'bond')[0] && (
                    <span className="text-sm text-neutral-400">Bond: <strong className="text-white">{getTag(order, 'bond')[0]}</strong></span>
                  )}
                </div>
              </CardContent>
            </Card>

            <NextStep side={side} status={status} />

            <Card className="border-neutral-800 bg-neutral-900/80 text-white">
              <CardContent className="p-5 sm:p-6">
                <h2 className="mb-3 text-base font-bold text-lime-400">Trade information</h2>
                <dl>
                  <DetailRow label="Payment methods" value={paymentMethods.length ? (
                    <div className="flex flex-wrap gap-2">{paymentMethods.map((method) => (
                      <span key={method} className="rounded-md bg-neutral-800 px-2.5 py-1 text-xs text-neutral-200">{method}</span>
                    ))}</div>
                  ) : '—'} />
                  <DetailRow label="Currency" value={currency ?? '—'} />
                  <DetailRow label="Network" value={getTag(order, 'network')[0] ?? '—'} />
                  <DetailRow label="Settlement layer" value={getTag(order, 'layer')[0] ?? '—'} />
                  <DetailRow label="Created" value={formatDate(order.created_at)} />
                  <DetailRow label="Order expires" value={formatDate(expiresAt)} />
                  <DetailRow label="Event retention" value={formatDate(getTag(order, 'expiration')[0])} />
                  {getTag(order, 'name')[0] && <DetailRow label="Maker name" value={getTag(order, 'name')[0]} />}
                  {getTag(order, 'g')[0] && <DetailRow label="Location" value={getTag(order, 'g')[0]} />}
                </dl>
              </CardContent>
            </Card>

            {rating && (
              <Card className="border-neutral-800 bg-neutral-900/80 text-white">
                <CardContent className="grid gap-4 p-5 sm:grid-cols-3 sm:p-6">
                  <div><p className="text-xs uppercase text-neutral-500">Rating</p><p className="mt-1 text-xl font-bold text-amber-300">★ {rating.rating}</p></div>
                  <div><p className="text-xs uppercase text-neutral-500">Reviews</p><p className="mt-1 text-xl font-bold">{rating.reviews}</p></div>
                  <div><p className="text-xs uppercase text-neutral-500">Trading history</p><p className="mt-1 text-xl font-bold">{rating.days} days</p></div>
                </CardContent>
              </Card>
            )}

            <Card className="border-neutral-800 bg-neutral-900/80 text-white">
              <CardContent className="p-5 sm:p-6">
                <h2 className="mb-3 text-base font-bold text-lime-400">Nostr event</h2>
                <dl>
                  <DetailRow label="Order ID" value={getTag(order, 'd')[0] ?? id} mono />
                  <DetailRow label="Event ID" value={order.id} mono />
                  <DetailRow label="Mostro pubkey" value={order.pubkey} mono />
                  <DetailRow label="Event kind" value={order.kind} />
                  <DetailRow label="Platform" value={getTag(order, 'y').join(' · ') || '—'} />
                  <DetailRow label="Document type" value={getTag(order, 'z')[0] ?? '—'} />
                  <DetailRow label="Source" value={getTag(order, 'source')[0] ?? '—'} mono />
                  <DetailRow label="Signature" value={order.sig} mono />
                  {order.content && <DetailRow label="Content" value={order.content} mono />}
                  {extraTags.map((tag, index) => (
                    <DetailRow key={`${tag[0]}-${index}`} label={tag[0]} value={tag.slice(1).join(' · ') || '—'} mono />
                  ))}
                </dl>
              </CardContent>
            </Card>
          </div>
        ) : null}
      </main>
    </div>
  );
}
