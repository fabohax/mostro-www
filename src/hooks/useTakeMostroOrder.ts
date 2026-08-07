'use client';

import { bytesToHex, hexToBytes } from '@noble/hashes/utils';
import { finalizeEvent, generateSecretKey, getPublicKey, nip13, nip19, nip44, verifyEvent } from 'nostr-tools';
import { getAuthSession } from '@/lib/authStorage';
import { getRelayUrl, parseRelayMessage } from '@/lib/relay';

const MOSTRO_MESSAGE_KIND = 14;
const RESPONSE_TIMEOUT_MS = 45_000;
const MESSAGE_EXPIRATION_SECONDS = 24 * 60 * 60;
const MOSTRO_POW_DIFFICULTY = 6;
const DEFAULT_MOSTRO_PUBKEY = 'npub1stagewtcks78nvs4vkzm4skqzytk5gwj46kkm8mu2awqqklgswgqfvtamr';

interface MostroResponse {
  order?: {
    id?: string;
    request_id?: number;
    action?: string;
    payload?: {
      payment_request?: unknown[];
      cant_do?: string | null;
      order?: { amount?: number };
    } | null;
  };
}

export interface TakeOrderResult {
  action: string;
  invoice?: string;
  amount?: number;
}

function getMostroPubkey(): string {
  const configured = process.env.NEXT_PUBLIC_MOSTRO_PUBKEY?.trim() || DEFAULT_MOSTRO_PUBKEY;
  return configured.startsWith('npub1') ? nip19.decode(configured).data as string : configured;
}

function readResponse(event: Parameters<typeof verifyEvent>[0], conversationKey: Uint8Array): MostroResponse | null {
  if (!verifyEvent(event)) return null;
  try {
    const content = JSON.parse(nip44.v2.decrypt(event.content, conversationKey)) as unknown;
    return Array.isArray(content) && typeof content[0] === 'object' && content[0] !== null
      ? content[0] as MostroResponse
      : null;
  } catch {
    return null;
  }
}

export async function takeMostroOrder(orderId: string, orderSide: string): Promise<TakeOrderResult> {
  const ownerNpub = getAuthSession()?.npub;
  if (!ownerNpub) throw new Error('Log in before taking an order');
  const relay = getRelayUrl();
  if (!relay) throw new Error('Relay URL is not defined');

  const mostroPubkey = getMostroPubkey();
  const tradeSecretKey = generateSecretKey();
  const tradePubkey = getPublicKey(tradeSecretKey);
  const conversationKey = nip44.v2.utils.getConversationKey(tradeSecretKey, mostroPubkey);
  const requestId = crypto.getRandomValues(new Uint32Array(1))[0];
  const now = Math.floor(Date.now() / 1000);
  const action = orderSide === 'sell' ? 'take-sell' : 'take-buy';
  const logicalMessage = { order: { version: 2, id: orderId, request_id: requestId, action, payload: null } };
  const unsignedEvent = nip13.minePow({
    pubkey: tradePubkey,
    kind: MOSTRO_MESSAGE_KIND,
    created_at: now,
    tags: [['p', mostroPubkey], ['expiration', String(now + MESSAGE_EXPIRATION_SECONDS)]],
    content: nip44.v2.encrypt(JSON.stringify([logicalMessage, null, null]), conversationKey),
  }, MOSTRO_POW_DIFFICULTY);
  const event = finalizeEvent({
    kind: unsignedEvent.kind,
    created_at: unsignedEvent.created_at,
    tags: unsignedEvent.tags,
    content: unsignedEvent.content,
  }, tradeSecretKey);

  return new Promise<TakeOrderResult>((resolve, reject) => {
    const socket = new WebSocket(relay);
    const subscriptionId = `take-order-${requestId}`;
    let settled = false;
    const finish = (error?: Error, result?: TakeOrderResult) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(['CLOSE', subscriptionId]));
      socket.close();
      if (error) reject(error); else resolve(result!);
    };
    const timeout = window.setTimeout(() => finish(new Error('Mostro did not respond within 45 seconds')), RESPONSE_TIMEOUT_MS);

    socket.onopen = () => {
      socket.send(JSON.stringify(['REQ', subscriptionId, {
        kinds: [MOSTRO_MESSAGE_KIND], authors: [mostroPubkey], '#p': [tradePubkey], since: now - 10,
      }]));
      socket.send(JSON.stringify(['EVENT', event]));
    };
    socket.onmessage = (message) => {
      const data = parseRelayMessage(message.data);
      if (!data) return;
      if (data[0] === 'OK' && data[1] === event.id && data[2] !== true) {
        finish(new Error(typeof data[3] === 'string' ? data[3] : 'Relay rejected the take request'));
        return;
      }
      const responseEvent = data[2] as Parameters<typeof verifyEvent>[0] | undefined;
      if (data[0] !== 'EVENT' || data[1] !== subscriptionId || !responseEvent) return;
      const responseOrder = readResponse(responseEvent, conversationKey)?.order;
      if (!responseOrder || (responseOrder.id && responseOrder.id !== orderId)) return;
      if (responseOrder.request_id !== undefined && responseOrder.request_id !== requestId) return;
      if (responseOrder.action === 'cant-do') {
        finish(new Error((responseOrder.payload?.cant_do || 'Mostro could not take this order').replaceAll('_', ' ')));
        return;
      }

      const responseAction = responseOrder.action || 'waiting-seller-to-pay';
      const paymentRequest = responseOrder.payload?.payment_request;
      const invoice = Array.isArray(paymentRequest)
        ? paymentRequest.find((value): value is string => typeof value === 'string' && /^ln(bc|tb|bcrt)/i.test(value))
        : undefined;
      sessionStorage.setItem(`mostro-trade-key:${ownerNpub}:${orderId}`, bytesToHex(tradeSecretKey));
      finish(undefined, { action: responseAction, invoice, amount: responseOrder.payload?.order?.amount });
    };
    socket.onerror = () => finish(new Error('Could not connect to the Mostro relay'));
  });
}

export async function cancelMostroTake(orderId: string): Promise<TakeOrderResult> {
  const ownerNpub = getAuthSession()?.npub;
  if (!ownerNpub) throw new Error('Your login session expired');
  const storedTradeKey = sessionStorage.getItem(`mostro-trade-key:${ownerNpub}:${orderId}`);
  if (!storedTradeKey || !/^[0-9a-f]{64}$/i.test(storedTradeKey)) {
    throw new Error('The trade key for this take request is unavailable');
  }
  const relay = getRelayUrl();
  if (!relay) throw new Error('Relay URL is not defined');

  const tradeSecretKey = hexToBytes(storedTradeKey);
  const mostroPubkey = getMostroPubkey();
  const tradePubkey = getPublicKey(tradeSecretKey);
  const conversationKey = nip44.v2.utils.getConversationKey(tradeSecretKey, mostroPubkey);
  const requestId = crypto.getRandomValues(new Uint32Array(1))[0];
  const now = Math.floor(Date.now() / 1000);
  const logicalMessage = { order: { version: 2, id: orderId, request_id: requestId, action: 'cancel', payload: null } };
  const unsignedEvent = nip13.minePow({
    pubkey: tradePubkey,
    kind: MOSTRO_MESSAGE_KIND,
    created_at: now,
    tags: [['p', mostroPubkey], ['expiration', String(now + MESSAGE_EXPIRATION_SECONDS)]],
    content: nip44.v2.encrypt(JSON.stringify([logicalMessage, null, null]), conversationKey),
  }, MOSTRO_POW_DIFFICULTY);
  const event = finalizeEvent({
    kind: unsignedEvent.kind,
    created_at: unsignedEvent.created_at,
    tags: unsignedEvent.tags,
    content: unsignedEvent.content,
  }, tradeSecretKey);

  return new Promise<TakeOrderResult>((resolve, reject) => {
    const socket = new WebSocket(relay);
    const subscriptionId = `cancel-take-${requestId}`;
    let settled = false;
    const finish = (error?: Error, result?: TakeOrderResult) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(['CLOSE', subscriptionId]));
      socket.close();
      if (error) reject(error); else resolve(result!);
    };
    const timeout = window.setTimeout(() => finish(new Error('Mostro did not confirm cancellation within 45 seconds')), RESPONSE_TIMEOUT_MS);

    socket.onopen = () => {
      socket.send(JSON.stringify(['REQ', subscriptionId, {
        kinds: [MOSTRO_MESSAGE_KIND], authors: [mostroPubkey], '#p': [tradePubkey], since: now - 10,
      }]));
      socket.send(JSON.stringify(['EVENT', event]));
    };
    socket.onmessage = (message) => {
      const data = parseRelayMessage(message.data);
      if (!data) return;
      if (data[0] === 'OK' && data[1] === event.id && data[2] !== true) {
        finish(new Error(typeof data[3] === 'string' ? data[3] : 'Relay rejected the cancel request'));
        return;
      }
      const responseEvent = data[2] as Parameters<typeof verifyEvent>[0] | undefined;
      if (data[0] !== 'EVENT' || data[1] !== subscriptionId || !responseEvent) return;
      const responseOrder = readResponse(responseEvent, conversationKey)?.order;
      if (!responseOrder || (responseOrder.id && responseOrder.id !== orderId)) return;
      if (responseOrder.action === 'cant-do') {
        finish(new Error((responseOrder.payload?.cant_do || 'Mostro could not cancel this request').replaceAll('_', ' ')));
        return;
      }
      if (responseOrder.action !== 'canceled') return;
      finish(undefined, { action: 'canceled' });
    };
    socket.onerror = () => finish(new Error('Could not connect to the Mostro relay'));
  });
}
