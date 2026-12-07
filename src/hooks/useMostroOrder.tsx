'use client';

import { useState } from 'react';
import { bytesToHex } from '@noble/hashes/utils';
import {
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
  nip13,
  nip19,
  nip44,
  verifyEvent,
} from 'nostr-tools';
import { getRelayUrl, parseRelayMessage } from '@/lib/relay';
import { addOrderNotification } from '@/lib/orderNotifications';
import { getAuthSession } from '@/lib/authStorage';

const MOSTRO_MESSAGE_KIND = 14;
const RESPONSE_TIMEOUT_MS = 30_000;
const MESSAGE_EXPIRATION_SECONDS = 24 * 60 * 60;
const MOSTRO_POW_DIFFICULTY = 6;
const DEFAULT_MOSTRO_PUBKEY = 'npub1stagewtcks78nvs4vkzm4skqzytk5gwj46kkm8mu2awqqklgswgqfvtamr';

export interface OrderPayload {
  type: 'buy' | 'sell';
  amount: number;
  fiat_code: string;
  fiat_amount: number;
  payment_method: string;
  premium: number;
}

export interface NostrEvent {
  kind: number;
  created_at: number;
  tags: string[][];
  content: string;
  pubkey: string;
  id: string;
  sig: string;
}

interface MostroOrder {
  id?: string;
  kind?: string;
  status?: string;
  amount?: number;
  fiat_code?: string;
  fiat_amount?: number;
  payment_method?: string;
  premium?: number;
  created_at?: number;
}

interface MostroMessage {
  order?: {
    version?: number;
    id?: string;
    request_id?: number;
    action?: string;
    payload?: { order?: MostroOrder; cant_do?: string | null } | null;
  };
}

function formatCantDoReason(reason?: string | null): string {
  if (!reason) return 'Mostro rejected the order';
  return `Mostro rejected the order: ${reason.replaceAll('_', ' ')}`;
}

function getMostroPubkey(): string {
  const configured = process.env.NEXT_PUBLIC_MOSTRO_PUBKEY?.trim() || DEFAULT_MOSTRO_PUBKEY;

  if (/^[0-9a-f]{64}$/i.test(configured)) return configured.toLowerCase();

  try {
    const decoded = nip19.decode(configured);
    if (decoded.type === 'npub' && typeof decoded.data === 'string') return decoded.data;
  } catch {
    // Report one configuration-focused error for malformed bech32 values.
  }

  throw new Error('Mostro public key must be an npub or 64-character hex key');
}

function readMostroMessage(event: NostrEvent, conversationKey: Uint8Array): MostroMessage | null {
  if (event.kind !== MOSTRO_MESSAGE_KIND || !verifyEvent(event)) return null;

  try {
    const plaintext = nip44.v2.decrypt(event.content, conversationKey);
    const content: unknown = JSON.parse(plaintext);
    if (!Array.isArray(content) || typeof content[0] !== 'object' || content[0] === null) return null;
    return content[0] as MostroMessage;
  } catch {
    return null;
  }
}

export function useMostroOrder() {
  const [status, setStatus] = useState<string | null>(null);
  const [latestOrder, setLatestOrder] = useState<NostrEvent | null>(null);
  const [relayResponse, setRelayResponse] = useState<NostrEvent | null>(null);

  const sendOrder = async (order: OrderPayload): Promise<string> => {
    const relay = getRelayUrl();
    if (!relay) throw new Error('Relay URL is not defined');

    const mostroPubkey = getMostroPubkey();
    const tradeSecretKey = generateSecretKey();
    const tradePubkey = getPublicKey(tradeSecretKey);
    const conversationKey = nip44.v2.utils.getConversationKey(tradeSecretKey, mostroPubkey);
    const requestId = crypto.getRandomValues(new Uint32Array(1))[0];
    const now = Math.floor(Date.now() / 1000);
    const logicalMessage: MostroMessage = {
      order: {
        version: 2,
        request_id: requestId,
        action: 'new-order',
        payload: {
          order: {
            kind: order.type,
            status: 'pending',
            amount: order.amount,
            fiat_code: order.fiat_code,
            fiat_amount: order.fiat_amount,
            payment_method: order.payment_method,
            premium: order.premium,
            created_at: 0,
          },
        },
      },
    };

    // Full-privacy mode: the one-time trade key is the identity, so no stable
    // identity proof or inner trade signature is included.
    const plaintext = JSON.stringify([logicalMessage, null, null]);
    setStatus('Preparing proof of work');
    const unsignedEvent = nip13.minePow({
      pubkey: tradePubkey,
      kind: MOSTRO_MESSAGE_KIND,
      created_at: now,
      tags: [
        ['p', mostroPubkey],
        ['expiration', String(now + MESSAGE_EXPIRATION_SECONDS)],
      ],
      content: nip44.v2.encrypt(plaintext, conversationKey),
    }, MOSTRO_POW_DIFFICULTY);
    const event = finalizeEvent({
      kind: unsignedEvent.kind,
      created_at: unsignedEvent.created_at,
      tags: unsignedEvent.tags,
      content: unsignedEvent.content,
    }, tradeSecretKey) as NostrEvent;

    setStatus('Connecting to relay');
    setRelayResponse(null);

    return new Promise<string>((resolve, reject) => {
      const socket = new WebSocket(relay);
      const subscriptionId = `mostro-order-${requestId}`;
      let settled = false;

      const finish = (error?: Error, orderId?: string) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeout);
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify(['CLOSE', subscriptionId]));
        }
        socket.close();
        if (error) reject(error);
        else resolve(orderId!);
      };

      const timeout = window.setTimeout(() => {
        setStatus('Mostro confirmation timed out');
        finish(new Error('Mostro did not confirm the order within 30 seconds'));
      }, RESPONSE_TIMEOUT_MS);

      socket.onopen = () => {
        // Subscribe first so a fast response cannot arrive before we are listening.
        socket.send(JSON.stringify(['REQ', subscriptionId, {
          kinds: [MOSTRO_MESSAGE_KIND],
          authors: [mostroPubkey],
          '#p': [tradePubkey],
          since: now - 10,
        }]));
        socket.send(JSON.stringify(['EVENT', event]));
        setLatestOrder(event);
        setStatus('Waiting for relay acknowledgment');
      };

      socket.onmessage = (message) => {
        const data = parseRelayMessage(message.data);
        if (!data) return;

        if (data[0] === 'OK' && data[1] === event.id) {
          if (data[2] !== true) {
            const reason = typeof data[3] === 'string' ? data[3] : 'relay rejected the event';
            setStatus('Order rejected by relay');
            finish(new Error(reason));
            return;
          }
          setStatus('Order published; waiting for Mostro');
          return;
        }

        const responseEvent = data[2] as NostrEvent | undefined;
        if (data[0] !== 'EVENT' || data[1] !== subscriptionId || !responseEvent) return;

        const response = readMostroMessage(responseEvent, conversationKey);
        const responseOrder = response?.order;
        if (!responseOrder || (responseOrder.request_id !== undefined && responseOrder.request_id !== requestId)) return;

        if (responseOrder.action === 'cant-do') {
          const message = formatCantDoReason(responseOrder.payload?.cant_do);
          setRelayResponse(responseEvent);
          setStatus('Order rejected by Mostro');
          addOrderNotification({ message, type: 'rejected' });
          finish(new Error(message));
          return;
        }

        if (responseOrder.action === 'pay-bond-invoice') {
          setRelayResponse(responseEvent);
          setStatus('This Mostro node requires a maker bond');
          addOrderNotification({
            message: 'Mostro requires a maker bond for this order',
            type: 'action-required',
          });
          finish(new Error('This Mostro node requires a maker bond, which is not supported yet'));
          return;
        }
        if (responseOrder.action !== 'new-order') return;

        const orderId = responseOrder.id ?? responseOrder.payload?.order?.id;
        if (!orderId) return;

        const ownerNpub = getAuthSession()?.npub;
        if (!ownerNpub) {
          finish(new Error('Your login session expired before the order was confirmed'));
          return;
        }
        sessionStorage.setItem(`mostro-trade-key:${ownerNpub}:${orderId}`, bytesToHex(tradeSecretKey));
        addOrderNotification({
          message: 'Mostro confirmed your order',
          orderId,
          type: 'confirmed',
        });
        setRelayResponse(responseEvent);
        setStatus('Order confirmed by Mostro');
        finish(undefined, orderId);
      };

      socket.onerror = () => {
        setStatus('Relay connection error');
        finish(new Error('Could not connect to the relay'));
      };
    });
  };

  return { sendOrder, status, latestOrder, relayResponse };
}

export function MostroOrderStatus({ status }: { status: string | null }) {
  return <div className="text-sm text-center text-white font-mono mt-2" aria-live="polite">
    {status && <p>Status: {status}</p>}
  </div>;
}

export function MostroOrderPreview({ order }: { order: NostrEvent | null }) {
  if (!order) return null;
  return <details className="mt-6 rounded border border-neutral-700 bg-neutral-950 text-sm text-white">
    <summary className="cursor-pointer px-4 py-3 font-semibold text-neutral-300">Technical details</summary>
    <div className="border-t border-neutral-800 p-4 font-mono">
      <p className="mb-2 font-bold text-lime-400">Encrypted request event</p>
      <pre className="whitespace-pre-wrap break-words">{JSON.stringify(order, null, 2)}</pre>
    </div>
  </details>;
}

export function MostroRelayResponse({ response }: { response: NostrEvent | null }) {
  if (!response) return null;
  return <details className="mt-4 rounded border border-neutral-700 bg-neutral-900 text-sm text-white">
    <summary className="cursor-pointer px-4 py-3 font-semibold text-neutral-300">Technical details</summary>
    <div className="border-t border-neutral-800 p-4 font-mono">
      <p className="mb-2 font-bold text-blue-400">Encrypted Mostro confirmation</p>
      <pre className="whitespace-pre-wrap break-words">{JSON.stringify(response, null, 2)}</pre>
    </div>
  </details>;
}
