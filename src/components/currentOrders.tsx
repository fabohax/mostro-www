'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { getRelayUrls, parseRelayMessage } from '@/lib/relay';
import { getOrderNotifications, ORDER_NOTIFICATIONS_UPDATED } from '@/lib/orderNotifications';
import { verifyEvent } from 'nostr-tools';

const MOSTRO_ORDER_KIND = 38383;
const ORDER_LOOKBACK_SECONDS = 7 * 24 * 60 * 60;
const MAX_VISIBLE_ORDERS = 20;
const CLOSED_ORDER_STATUSES = new Set(['canceled', 'cancelled', 'expired', 'settled', 'success', 'completed']);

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

function isNewer(next: MostroOrderEvent, current?: MostroOrderEvent): boolean {
  return !current || next.created_at > current.created_at ||
    (next.created_at === current.created_at && next.id > current.id);
}

function toAvailableOrder(event: MostroOrderEvent): AvailableOrder | null {
  const orderId = getTag(event, 'd')?.[0];
  const type = getTag(event, 'k')?.[0];
  const status = getTag(event, 's')?.[0];
  const currency = getTag(event, 'f')?.[0];
  const expiresAt = Number(getTag(event, 'expiration')?.[0] ?? getTag(event, 'expires_at')?.[0]);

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

export function UserOpenOrders() {
  const [orderIds, setOrderIds] = useState<string[]>([]);
  const [orders, setOrders] = useState<MostroOrderEvent[]>([]);
  const [relayStatus, setRelayStatus] = useState<'connecting' | 'loading' | 'ready' | 'error'>('connecting');

  useEffect(() => {
    const refreshIds = () => setOrderIds(Array.from(new Set(
      getOrderNotifications()
        .filter((notification) => notification.orderId && notification.type === 'confirmed')
        .map((notification) => notification.orderId as string)
    )));
    refreshIds();
    window.addEventListener(ORDER_NOTIFICATIONS_UPDATED, refreshIds);
    return () => window.removeEventListener(ORDER_NOTIFICATIONS_UPDATED, refreshIds);
  }, []);

  const orderKey = orderIds.join(',');

  useEffect(() => {
    if (!orderKey) {
      setOrders([]);
      return;
    }

    setRelayStatus('connecting');
    setOrders([]);
    const trackedIds = orderKey.split(',');
    const latestByOrder = new Map<string, MostroOrderEvent>();
    const relays = getRelayUrls();
    if (!relays.length) {
      setRelayStatus('error');
      return;
    }
    let closedRelays = 0;
    let ready = false;
    let active = true;
    const sockets = relays.map((relay, index) => {
      const socket = new WebSocket(relay);
      const subscriptionId = `user-open-orders-${index}`;
      socket.onopen = () => {
        setRelayStatus('loading');
        socket.send(JSON.stringify(['REQ', subscriptionId, { kinds: [MOSTRO_ORDER_KIND], '#d': trackedIds }]));
      };
      socket.onmessage = (message) => {
        const data = parseRelayMessage(message.data);
        if (data?.[0] === 'EOSE' && data[1] === subscriptionId) {
          ready = true;
          setRelayStatus('ready');
          return;
        }
        const event = data?.[2] as MostroOrderEvent | undefined;
        if (data?.[0] !== 'EVENT' || data[1] !== subscriptionId || !event || !verifyEvent(event)) return;
        const orderId = getTag(event, 'd')?.[0];
        if (!orderId || !trackedIds.includes(orderId) || !isNewer(event, latestByOrder.get(orderId))) return;
        latestByOrder.set(orderId, event);
        setOrders(Array.from(latestByOrder.values()).filter((candidate) => {
          const status = getTag(candidate, 's')?.[0];
          return Boolean(status && !CLOSED_ORDER_STATUSES.has(status));
        }).sort((a, b) => b.created_at - a.created_at));
      };
      socket.onclose = () => {
        closedRelays += 1;
        if (active && !ready && closedRelays === relays.length) setRelayStatus('error');
      };
      return socket;
    });
    return () => {
      active = false;
      sockets.forEach((socket) => socket.close());
    };
  }, [orderKey]);

  if (!orderIds.length) return null;

  return (
    <section className="mb-8 space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-bold">Your open orders</h2>
        {relayStatus === 'ready' && <span className="text-xs text-lime-400">Live</span>}
      </div>
      {!orders.length && (relayStatus === 'connecting' || relayStatus === 'loading') && (
        <div className="flex items-center gap-3 text-sm text-neutral-400"><Spinner label="Loading your open orders" /><span>Checking relay for your orders…</span></div>
      )}
      {!orders.length && relayStatus === 'ready' && <p className="text-sm text-neutral-500">No open orders.</p>}
      {!orders.length && relayStatus === 'error' && <p className="text-sm text-red-400">Unable to load your open orders.</p>}
      {orders.map((event) => {
        const orderId = getTag(event, 'd')?.[0] as string;
        const side = getTag(event, 'k')?.[0] ?? 'order';
        const status = getTag(event, 's')?.[0] ?? 'unknown';
        const amount = getTag(event, 'amt')?.[0] ?? '0';
        const currency = getTag(event, 'f')?.[0] ?? '';
        const fiat = getTag(event, 'fa')?.join('–') ?? '—';
        return (
          <Link key={orderId} href={`/order/${encodeURIComponent(orderId)}`} className="block rounded-lg border border-lime-900 bg-lime-950/20 p-4 transition-colors hover:border-lime-600">
            <div className="flex items-center justify-between gap-3">
              <span className="font-bold uppercase text-white">{side} BTC</span>
              <span className="rounded-full border border-lime-800 px-2 py-1 text-xs font-bold uppercase text-lime-300">{status}</span>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
              <div><p className="text-neutral-500">Bitcoin</p><p>{amount === '0' ? 'Market' : `${Number(amount).toLocaleString()} sats`}</p></div>
              <div><p className="text-neutral-500">Fiat</p><p>{fiat} {currency}</p></div>
            </div>
          </Link>
        );
      })}
    </section>
  );
}

export default function CurrentOrders() {
  const [orders, setOrders] = useState<AvailableOrder[]>([]);
  const [selectedSide, setSelectedSide] = useState<'buy' | 'sell'>('buy');
  const [searchQuery, setSearchQuery] = useState('');
  const [currencyFilter, setCurrencyFilter] = useState('');
  const [paymentFilter, setPaymentFilter] = useState('');
  const [minAmount, setMinAmount] = useState('');
  const [maxAmount, setMaxAmount] = useState('');
  const [minPremium, setMinPremium] = useState('');
  const [maxPremium, setMaxPremium] = useState('');
  const [sortBy, setSortBy] = useState<'newest' | 'amount-asc' | 'amount-desc' | 'premium-asc' | 'premium-desc'>('newest');
  const [relayStatus, setRelayStatus] = useState<'connecting' | 'loading' | 'ready' | 'error'>('connecting');

  useEffect(() => {
    const relays = getRelayUrls();

    if (relays.length === 0) {
      console.error('No valid relay URL is defined');
      setRelayStatus('error');
      return;
    }

    const latestByOrder = new Map<string, MostroOrderEvent>();
    let completedRelays = 0;
    let usableRelays = 0;
    let active = true;

    const updateOrders = (relayOrder: MostroOrderEvent) => {
      const orderId = getTag(relayOrder, 'd')?.[0];
      if (!orderId || !isNewer(relayOrder, latestByOrder.get(orderId))) return;

      latestByOrder.set(orderId, relayOrder);
      setOrders(
        Array.from(latestByOrder.values())
          .map(toAvailableOrder)
          .filter((order): order is AvailableOrder => order !== null)
          .sort((a, b) => b.event.created_at - a.event.created_at)
      );
    };

    const sockets = relays.map((relay, index) => {
      const subscriptionId = `mostro-orders-${index}`;
      const socket = new WebSocket(relay);

      socket.onopen = () => {
        if (!active) return;
        usableRelays += 1;
        setRelayStatus('loading');
        socket.send(JSON.stringify([
          'REQ',
          subscriptionId,
          {
            kinds: [MOSTRO_ORDER_KIND],
            '#z': ['order'],
            since: Math.floor(Date.now() / 1000) - ORDER_LOOKBACK_SECONDS,
            limit: 200,
          },
        ]));
      };

      socket.onmessage = (message) => {
        if (!active) return;
        try {
          const data = parseRelayMessage(message.data);
          if (data?.[0] === 'EOSE' && data[1] === subscriptionId) {
            setRelayStatus('ready');
            return;
          }

          const relayOrder = data?.[2] as MostroOrderEvent | undefined;
          if (
            data?.[0] === 'EVENT' &&
            data[1] === subscriptionId &&
            relayOrder?.kind === MOSTRO_ORDER_KIND &&
            getTag(relayOrder, 'z')?.[0] === 'order' &&
            verifyEvent(relayOrder)
          ) {
            updateOrders(relayOrder);
          }
        } catch (error) {
          console.error(`[Relay] Error parsing message from ${relay}:`, error);
        }
      };

      socket.onclose = () => {
        completedRelays += 1;
        if (active && completedRelays === relays.length && usableRelays === 0) setRelayStatus('error');
      };

      return socket;
    });

    return () => {
      active = false;
      sockets.forEach((socket) => socket.close());
    };
  }, []);

  const sideOrders = orders.filter((order) => order.type === selectedSide);
  const currencies = Array.from(new Set(sideOrders.map((order) => order.currency))).sort();
  const paymentMethods = Array.from(new Set(sideOrders.flatMap((order) => order.paymentMethods))).sort();
  const filteredOrders = sideOrders.filter((order) => {
    const amount = Number(getTag(order.event, 'amt')?.[0] ?? 0);
    const premium = Number(order.premium);
    const query = searchQuery.trim().toLowerCase();
    const matchesSearch = !query || [order.orderId, order.currency, ...order.paymentMethods].some((value) => value.toLowerCase().includes(query));
    return matchesSearch && (!currencyFilter || order.currency === currencyFilter) &&
      (!paymentFilter || order.paymentMethods.includes(paymentFilter)) &&
      (!minAmount || amount >= Number(minAmount)) && (!maxAmount || amount <= Number(maxAmount)) &&
      (!minPremium || premium >= Number(minPremium)) && (!maxPremium || premium <= Number(maxPremium));
  });
  const visibleOrders = [...filteredOrders].sort((a, b) => {
    if (sortBy === 'amount-asc') return Number(getTag(a.event, 'amt')?.[0] ?? 0) - Number(getTag(b.event, 'amt')?.[0] ?? 0);
    if (sortBy === 'amount-desc') return Number(getTag(b.event, 'amt')?.[0] ?? 0) - Number(getTag(a.event, 'amt')?.[0] ?? 0);
    if (sortBy === 'premium-asc') return Number(a.premium) - Number(b.premium);
    if (sortBy === 'premium-desc') return Number(b.premium) - Number(a.premium);
    return b.event.created_at - a.event.created_at;
  }).slice(0, MAX_VISIBLE_ORDERS);
  const activeFilters = [
    searchQuery.trim() && `Search: ${searchQuery.trim()}`,
    currencyFilter && `Currency: ${currencyFilter}`,
    paymentFilter && `Payment: ${paymentFilter}`,
    minAmount && `Min sats: ${Number(minAmount).toLocaleString()}`,
    maxAmount && `Max sats: ${Number(maxAmount).toLocaleString()}`,
    minPremium && `Min premium: ${minPremium}%`,
    maxPremium && `Max premium: ${maxPremium}%`,
  ].filter(Boolean) as string[];

  const clearFilters = () => {
    setCurrencyFilter(''); setPaymentFilter(''); setMinAmount(''); setMaxAmount('');
    setMinPremium(''); setMaxPremium(''); setSearchQuery('');
  };

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4 text-white sm:p-6">
      <UserOpenOrders />
      <div className="flex items-start justify-between gap-4">
        <h2 className="text-lg font-bold sm:text-xl">Recent Public Mostro Orders</h2>
        {relayStatus === 'ready' && <span className="text-xs text-lime-400">Live</span>}
      </div>

      <div
        aria-label="Filter orders by side"
        className="grid grid-cols-2 rounded-lg border border-neutral-700 bg-neutral-900 p-1"
        role="group"
      >
        {(['buy', 'sell'] as const).map((side) => (
          <button
            key={side}
            type="button"
            aria-pressed={selectedSide === side}
            onClick={() => setSelectedSide(side)}
            className={`rounded-md px-4 py-2 text-sm font-bold transition-colors cursor-pointer ${
              selectedSide === side
                ? side === 'buy'
                  ? 'bg-lime-500 text-black'
                  : 'bg-orange-500 text-black'
                : 'text-neutral-400 hover:bg-neutral-800 hover:text-white'
            }`}
          >
            {side.toUpperCase()}
          </button>
        ))}
      </div>

      <section aria-label="Search and filter orders" className="space-y-3 rounded-lg border border-neutral-700 bg-neutral-900 p-4">
        <label className="block space-y-1 text-xs text-neutral-400">Search orders
          <input type="search" value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} placeholder="Order ID, currency, or payment method" className="w-full rounded-md border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-white" />
        </label>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="space-y-1 text-xs text-neutral-400">Currency
            <Select value={currencyFilter || 'all'} onValueChange={(value) => setCurrencyFilter(value === 'all' ? '' : value)}>
              <SelectTrigger className="w-full border-neutral-700 bg-neutral-950 text-white"><SelectValue /></SelectTrigger>
              <SelectContent className="border-neutral-700 bg-neutral-900 text-white">
                <SelectItem value="all" className="text-white focus:bg-neutral-800 focus:text-white">All currencies</SelectItem>
                {currencies.map((currency) => <SelectItem key={currency} value={currency} className="text-white focus:bg-neutral-800 focus:text-white">{currency}</SelectItem>)}
              </SelectContent>
            </Select>
          </label>
          <label className="space-y-1 text-xs text-neutral-400">Payment method
            <Select value={paymentFilter || 'all'} onValueChange={(value) => setPaymentFilter(value === 'all' ? '' : value)}>
              <SelectTrigger className="w-full border-neutral-700 bg-neutral-950 text-white"><SelectValue /></SelectTrigger>
              <SelectContent className="max-w-[min(24rem,calc(100vw-2rem))] border-neutral-700 bg-neutral-900 text-white">
                <SelectItem value="all" className="text-white focus:bg-neutral-800 focus:text-white">All payment methods</SelectItem>
                {paymentMethods.map((method) => <SelectItem key={method} value={method} className="text-white focus:bg-neutral-800 focus:text-white">{method}</SelectItem>)}
              </SelectContent>
            </Select>
          </label>
          <label className="space-y-1 text-xs text-neutral-400">Sort by
            <Select value={sortBy} onValueChange={(value) => setSortBy(value as typeof sortBy)}>
              <SelectTrigger className="w-full border-neutral-700 bg-neutral-950 text-white"><SelectValue /></SelectTrigger>
              <SelectContent className="border-neutral-700 bg-neutral-900 text-white">
                <SelectItem value="newest" className="text-white focus:bg-neutral-800 focus:text-white">Newest</SelectItem>
                <SelectItem value="amount-asc" className="text-white focus:bg-neutral-800 focus:text-white">Amount: low to high</SelectItem>
                <SelectItem value="amount-desc" className="text-white focus:bg-neutral-800 focus:text-white">Amount: high to low</SelectItem>
                <SelectItem value="premium-asc" className="text-white focus:bg-neutral-800 focus:text-white">Premium: low to high</SelectItem>
                <SelectItem value="premium-desc" className="text-white focus:bg-neutral-800 focus:text-white">Premium: high to low</SelectItem>
              </SelectContent>
            </Select>
          </label>
          <label className="space-y-1 text-xs text-neutral-400">Minimum amount (sats)
            <input type="number" min="0" value={minAmount} onChange={(event) => setMinAmount(event.target.value)} placeholder="No minimum" className="w-full rounded-md border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-white" />
          </label>
          <label className="space-y-1 text-xs text-neutral-400">Maximum amount (sats)
            <input type="number" min="0" value={maxAmount} onChange={(event) => setMaxAmount(event.target.value)} placeholder="No maximum" className="w-full rounded-md border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-white" />
          </label>
          <label className="space-y-1 text-xs text-neutral-400">Minimum premium (%)
            <input type="number" step="any" value={minPremium} onChange={(event) => setMinPremium(event.target.value)} placeholder="No minimum" className="w-full rounded-md border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-white" />
          </label>
          <label className="space-y-1 text-xs text-neutral-400">Maximum premium (%)
            <input type="number" step="any" value={maxPremium} onChange={(event) => setMaxPremium(event.target.value)} placeholder="No maximum" className="w-full rounded-md border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-white" />
          </label>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-800 pt-3 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-neutral-400" aria-live="polite">
            <span className="font-semibold text-white">{filteredOrders.length} {filteredOrders.length === 1 ? 'result' : 'results'}</span>
            {activeFilters.length ? activeFilters.map((filter) => <span key={filter} className="rounded-full border border-neutral-700 px-2 py-1">{filter}</span>) : <span>No filters applied</span>}
          </div>
          {activeFilters.length > 0 && <button type="button" onClick={clearFilters} className="text-lime-400 hover:text-lime-300">Clear filters</button>}
        </div>
        {filteredOrders.length > MAX_VISIBLE_ORDERS && <p className="text-xs text-neutral-500">Showing {MAX_VISIBLE_ORDERS} of {filteredOrders.length} matching orders.</p>}
      </section>

      {(relayStatus === 'connecting' || relayStatus === 'loading') && (
        <div className="flex items-center justify-center gap-3 py-12 text-sm text-neutral-400">
          <Spinner label="Loading live orders" />
          <span>Loading live orders…</span>
        </div>
      )}

      {relayStatus === 'error' && (
        <p className="text-red-400">Unable to load live orders.</p>
      )}

      {visibleOrders.length === 0 && relayStatus === 'ready' && (
        <p className="text-gray-400">{activeFilters.length ? 'No orders match these filters.' : `No available ${selectedSide.toUpperCase()} orders right now.`}</p>
      )}

      {visibleOrders.map((order) => (
        <Card key={order.orderId} className="gap-4 bg-neutral-900 border border-neutral-700 py-4">
          <CardContent className="space-y-4 px-4 text-sm font-mono text-white">
            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <span className={order.type === 'sell' ? 'font-bold text-orange-400' : 'font-bold text-lime-400'}>
                {order.type.toUpperCase()} BTC
              </span>
              <span className="text-xs text-neutral-400">{new Date(order.event.created_at * 1000).toLocaleString()}</span>
            </div>
            <div className="grid grid-cols-1 gap-3 min-[380px]:grid-cols-2">
              <div><p className="text-neutral-500">Bitcoin</p><p>{order.amount}</p></div>
              <div><p className="text-neutral-500">Fiat</p><p>{order.fiatAmount} {order.currency}</p></div>
              <div><p className="text-neutral-500">Premium</p><p>{order.premium}%</p></div>
              <div><p className="text-neutral-500">Payment</p><p>{order.paymentMethods.join(', ') || '—'}</p></div>
            </div>
            <Link href={`/order/${encodeURIComponent(order.orderId)}`} className="block rounded-md bg-lime-500 px-4 py-2 text-center font-bold text-black hover:bg-lime-400">
              View trade details
            </Link>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
