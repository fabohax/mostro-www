'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Header from '@/components/header';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { getRelayUrl, parseRelayMessage } from '@/lib/relay';
import { verifyEvent } from 'nostr-tools';
import { Spinner } from '@/components/ui/spinner';
import { getAuthSession } from '@/lib/authStorage';
import { getOrderNotifications } from '@/lib/orderNotifications';
import { cancelMostroTake, takeMostroOrder, type TakeOrderResult } from '@/hooks/useTakeMostroOrder';
import { QRCodeSVG } from 'qrcode.react';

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
const ORDER_PROPAGATION_GRACE_MS = 5_000;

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

function OrderProgress({ side, status, deadline }: { side?: string; status?: string; deadline?: string }) {
  const isSeller = side === 'sell';
  const accepted = status === 'active';
  const closed = ['canceled', 'cancelled', 'expired', 'settled', 'success', 'completed'].includes(status ?? '');
  const currentStep = accepted ? 'Order accepted' : closed ? 'Order closed' : 'Order posted';
  const nextAction = accepted
    ? isSeller
      ? 'Open the private Mostro message and pay the Lightning hold invoice to lock bitcoin in escrow.'
      : 'Wait for Mostro to confirm escrow. Do not send fiat until the bitcoin is locked and payment instructions arrive.'
    : closed ? 'No further action is available for this order.' : 'Take the order to begin the trade.';
  return (
    <Card id="order-progress" className="scroll-mt-24 border-lime-700 bg-lime-950/30 text-white shadow-lg shadow-lime-950/20">
      <CardContent className="p-5 sm:p-6">
        <p className="text-xs font-bold uppercase tracking-[0.2em] text-lime-400">Trade progress</p>
        <ol className="mt-4 grid gap-2 sm:grid-cols-3" aria-label="Order lifecycle">
          {['Order posted', 'Escrow', 'Fiat payment and release'].map((step, index) => (
            <li key={step} className={`rounded-lg border p-3 text-sm ${index === (accepted ? 1 : closed ? 2 : 0) ? 'border-lime-600 bg-lime-950/50 text-lime-200' : 'border-neutral-700 bg-neutral-900/60 text-neutral-500'}`}>
              <span className="block text-[10px] font-bold uppercase tracking-wider">{index === (accepted ? 1 : closed ? 2 : 0) ? 'Current step' : `Step ${index + 1}`}</span>
              <span className="mt-1 block font-semibold">{step}</span>
            </li>
          ))}
        </ol>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div><p className="text-xs font-bold uppercase tracking-wider text-neutral-500">Current status</p><p className="mt-1 font-bold">{currentStep} <span className="font-normal text-neutral-400">({status ?? 'unknown'})</span></p></div>
          <div><p className="text-xs font-bold uppercase tracking-wider text-neutral-500">Next action</p><p className="mt-1 text-sm leading-6 text-neutral-200">{nextAction}</p></div>
        </div>
        {deadline && <p className="mt-4 border-t border-neutral-800 pt-3 text-sm text-amber-200"><strong>Order deadline:</strong> {formatDate(deadline)}</p>}
      </CardContent>
    </Card>
  );
}

function TakeOrderModal({ orderSide, publicStatus, result, error, loading, canceling, onCancel, onClose }: {
  orderSide?: string;
  publicStatus?: string;
  result: TakeOrderResult | null;
  error: string | null;
  loading: boolean;
  canceling: boolean;
  onCancel: () => void;
  onClose: () => void;
}) {
  const takingSellOrder = orderSide === 'sell';
  const escrowConfirmed = takingSellOrder && publicStatus === 'active';
  const needsBuyerInvoice = result?.action === 'add-invoice';
  const canceled = result?.action === 'canceled';
  const canCancelTake = Boolean(result && !canceled && publicStatus !== 'active');

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-black/80 p-3 backdrop-blur-sm sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="take-order-title">
      <Card className="my-3 w-full max-w-lg border-neutral-700 bg-neutral-900 text-white shadow-2xl sm:my-0">
        <CardContent className="space-y-5 p-4 sm:p-6">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-lime-400">
              {takingSellOrder ? 'Buying bitcoin' : 'Selling bitcoin'}
            </p>
            <h2 id="take-order-title" className="mt-2 text-xl font-bold">
              {takingSellOrder ? 'Awaiting seller escrow' : 'Escrow the sats'}
            </h2>
          </div>

          {loading && (
            <div className="flex items-center gap-3 rounded-lg border border-neutral-700 bg-neutral-800 p-4 text-neutral-300">
              <Spinner label="Sending take order request" />
              <span>Reserving the order with Mostro…</span>
            </div>
          )}

          {error && <p className="rounded-lg border border-red-800 bg-red-950/40 p-4 text-sm text-red-200">{error}</p>}

          {!loading && !error && canceled && (
            <p className="rounded-lg border border-lime-800 bg-lime-950/30 p-4 text-sm font-bold text-lime-200">
              Take request canceled. The order can return to the public order book.
            </p>
          )}

          {!loading && !error && !canceled && takingSellOrder && (
            <div className="rounded-lg border border-amber-800 bg-amber-950/30 p-4">
              <p className="font-bold text-amber-200">{escrowConfirmed ? 'Seller escrow confirmed' : needsBuyerInvoice ? 'Payout invoice required' : 'Waiting for the seller'}</p>
              <p className="mt-2 text-sm leading-6 text-neutral-300">
                {escrowConfirmed
                  ? 'The bitcoin is locked. Follow Mostro’s payment instructions before sending fiat.'
                  : needsBuyerInvoice
                    ? `Mostro reserved the order and needs a Lightning invoice${result?.amount ? ` for ${result.amount.toLocaleString()} sats` : ''} before it can wait for seller escrow.`
                    : 'Do not send fiat. Keep this page open until Mostro confirms the seller locked the bitcoin.'}
              </p>
            </div>
          )}

          {!loading && !error && !canceled && !takingSellOrder && result?.invoice && (
            <div className="space-y-3">
              <p className="text-sm text-neutral-300">Pay this Lightning hold invoice to lock the sats in escrow:</p>
              <div className="mx-auto w-fit rounded-xl bg-white p-4">
                <QRCodeSVG
                  value={`lightning:${result.invoice}`}
                  size={224}
                  level="M"
                  marginSize={0}
                  title="Lightning escrow invoice"
                />
              </div>
              <div className="max-h-36 overflow-y-auto break-all rounded-lg border border-neutral-700 bg-black p-4 text-xs text-lime-300">{result.invoice}</div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Button type="button" variant="outline" onClick={() => void navigator.clipboard.writeText(result.invoice!)} className="h-12 border-neutral-600 bg-neutral-800 text-white hover:text-black cursor-pointer">COPY INVOICE</Button>
                <Button asChild className="h-12 bg-lime-500 font-bold text-black hover:bg-lime-400 cursor-pointer">
                  <a href={`lightning:${result.invoice}`}>OPEN WALLET</a>
                </Button>
              </div>
            </div>
          )}

          {!loading && !error && !canceled && !takingSellOrder && result && !result.invoice && (
            <p className="rounded-lg border border-amber-800 bg-amber-950/30 p-4 text-sm text-amber-200">
              Mostro responded with “{result.action}” but did not include a Lightning invoice.
            </p>
          )}

          {!loading && canCancelTake && (
            <Button
              type="button"
              variant="outline"
              disabled={canceling}
              onClick={onCancel}
              className="h-12 w-full cursor-pointer border-red-800 bg-red-950/30 font-bold text-red-300 hover:bg-red-900/40 hover:text-white"
            >
              {canceling ? <><Spinner label="Canceling take request" /> CANCELING…</> : 'CANCEL TAKE REQUEST'}
            </Button>
          )}

          {!loading && !canceling && <Button type="button" variant="ghost" onClick={onClose} className="h-11 w-full text-neutral-300 hover:bg-neutral-800 hover:text-white">CLOSE</Button>}
        </CardContent>
      </Card>
    </div>
  );
}

export default function OrderDetailsPage() {
  const params = useParams();
  const router = useRouter();
  const id = decodeURIComponent(Array.isArray(params?.id) ? params.id[0] : params?.id || '');
  const [order, setOrder] = useState<MostroOrderEvent | null>(null);
  const [loadState, setLoadState] = useState<'connecting' | 'loading' | 'empty'>('connecting');
  const [isOwnOrder, setIsOwnOrder] = useState(false);
  const [takeModalOpen, setTakeModalOpen] = useState(false);
  const [takeLoading, setTakeLoading] = useState(false);
  const [takeResult, setTakeResult] = useState<TakeOrderResult | null>(null);
  const [takeError, setTakeError] = useState<string | null>(null);
  const [takeCanceling, setTakeCanceling] = useState(false);

  useEffect(() => {
    setIsOwnOrder(getOrderNotifications().some((notification) => (
      notification.orderId === id && notification.type === 'confirmed'
    )));
  }, [id]);

  useEffect(() => {
    if (!id || id.length > 128) return;

    console.log('Listening for order ID:', id);
    const RELAY = getRelayUrl();

    if (!RELAY) {
      console.error('Relay URL is not defined');
      return;
    }

    let socket: WebSocket | null = null;
    let emptyStateTimer: number | undefined;
    let reconnectTimer: number | undefined;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      setLoadState('connecting');
      socket = new WebSocket(RELAY);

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
        socket?.send(JSON.stringify(req));
      };

      socket.onmessage = (msg) => {
        const data = parseRelayMessage(msg.data);
        if (!data) return;
        const relayOrder = data[2] as MostroOrderEvent | undefined;

        if (data[0] === 'EVENT' && relayOrder?.kind === 38383 && verifyEvent(relayOrder)) {
          console.log('Matching event received:', data[2]);
          if (emptyStateTimer) window.clearTimeout(emptyStateTimer);
          emptyStateTimer = undefined;
          setOrder((current) => (
            !current || relayOrder.created_at > current.created_at ||
            (relayOrder.created_at === current.created_at && relayOrder.id > current.id)
              ? relayOrder
              : current
          ));
        } else if (data[0] === 'EOSE') {
          console.log('End of subscription event received');
          if (!emptyStateTimer) {
            emptyStateTimer = window.setTimeout(() => {
              setLoadState((state) => state === 'loading' ? 'empty' : state);
            }, ORDER_PROPAGATION_GRACE_MS);
          }
        } else {
          console.warn('Unexpected message from relay:', data);
        }
      };

      socket.onerror = () => {
        console.error('WebSocket connection error; retrying');
        setLoadState('connecting');
        socket?.close();
      };

      socket.onclose = () => {
        if (emptyStateTimer) window.clearTimeout(emptyStateTimer);
        emptyStateTimer = undefined;
        if (!disposed) reconnectTimer = window.setTimeout(connect, 1_500);
      };
    };

    connect();

    return () => {
      disposed = true;
      if (emptyStateTimer) window.clearTimeout(emptyStateTimer);
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      socket?.close();
    };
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

                {status === 'pending' && !isOwnOrder && (
                  <div className="border-t border-neutral-800 p-5">
                    <Button
                      type="button"
                      onClick={() => {
                        if (!getAuthSession()) {
                          router.push('/auth');
                          return;
                        }
                        setTakeModalOpen(true);
                        setTakeLoading(true);
                        setTakeResult(null);
                        setTakeError(null);
                        setTakeCanceling(false);
                        void takeMostroOrder(id, side ?? '').then(setTakeResult).catch((takeOrderError: unknown) => {
                          setTakeError(takeOrderError instanceof Error ? takeOrderError.message : 'Unable to take this order');
                        }).finally(() => setTakeLoading(false));
                      }}
                      className="h-14 w-full cursor-pointer bg-lime-500 text-base font-black text-black hover:bg-lime-400"
                    >
                      TAKE ORDER
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>

            {isOwnOrder && <OrderProgress side={side} status={status} deadline={getTag(order, 'expires_at')[0]} />}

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
              <CardContent className="p-0">
                <details>
                <summary className="cursor-pointer px-5 py-4 font-semibold text-neutral-300 sm:px-6">Technical details</summary>
                <div className="border-t border-neutral-800 p-5 sm:p-6">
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
                </div>
                </details>
              </CardContent>
            </Card>
          </div>
        ) : null}
      </main>
      {takeModalOpen && (
        <TakeOrderModal
          orderSide={side}
          publicStatus={status}
          result={takeResult}
          error={takeError}
          loading={takeLoading}
          canceling={takeCanceling}
          onCancel={() => {
            setTakeCanceling(true);
            setTakeError(null);
            void cancelMostroTake(id).then(setTakeResult).catch((cancelError: unknown) => {
              setTakeError(cancelError instanceof Error ? cancelError.message : 'Unable to cancel this take request');
            }).finally(() => setTakeCanceling(false));
          }}
          onClose={() => setTakeModalOpen(false)}
        />
      )}
    </div>
  );
}
