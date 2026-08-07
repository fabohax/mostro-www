'use client';

import { useState } from 'react';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';
import { sha256 } from '@noble/hashes/sha256';
import { signAsync } from '@noble/secp256k1';
import { getAuthSession } from '@/lib/authStorage';
import { getRelayUrl, parseRelayMessage } from '@/lib/relay';
import { finalizeEvent, verifyEvent } from 'nostr-tools';

interface OrderPayload {
  type: string;
  amount: number;
  fiat_code: string;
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

export function useMostroOrder() {
  const [status, setStatus] = useState<string | null>(null);
  const [latestOrder, setLatestOrder] = useState<NostrEvent | null>(null);
  const [relayResponse, setRelayResponse] = useState<NostrEvent | null>(null);

  const sendOrder = async (order: OrderPayload): Promise<string | null> => {
    const session = getAuthSession();
    const privkey = session?.privateKey;
    const pubkey = session?.publicKey;

    if (!privkey || !pubkey) {
      setStatus('Missing keys');
      return null;
    }

    const now = Math.floor(Date.now() / 1000);
    const orderId = crypto.randomUUID();
    const tags: string[][] = [['d', orderId]];

    const rumor: (object | string)[] = [
      {
        order: {
          version: 1,
          action: 'new-order',
          trade_index: 1,
          payload: {
            order: {
              kind: order.type,
              status: 'pending',
              amount: 0,
              fiat_code: order.fiat_code,
              fiat_amount: order.amount,
              payment_method: order.payment_method,
              premium: order.premium,
              created_at: now,
            },
          },
        },
      },
    ];

    const rumorEncoded = JSON.stringify(rumor)
    const rumorHash = sha256(new TextEncoder().encode(rumorEncoded))
    const signature = await signAsync(rumorHash, hexToBytes(privkey))
    const r = signature.r.toString(16).padStart(64, '0')
    const s = signature.s.toString(16).padStart(64, '0')
    const fullSig = bytesToHex(new Uint8Array([...hexToBytes(r), ...hexToBytes(s)]))

    rumor.push(`1 ${fullSig}`)
    const content = JSON.stringify(rumor)

    const event = finalizeEvent({
      kind: 38383,
      created_at: now,
      tags,
      content,
    }, hexToBytes(privkey)) as NostrEvent;

    const RELAY = getRelayUrl();
    if (!RELAY) {
      setStatus('Relay URL is not defined');
      return null;
    }

    const socket = new WebSocket(RELAY);

    socket.onopen = () => {
      socket.send(JSON.stringify(['EVENT', event]));
      setStatus('Order sent');
      setLatestOrder(event);

      socket.send(
        JSON.stringify([
          'REQ',
          'order-response',
          {
            kinds: [23196],
            '#e': [event.id],
          },
        ])
      );
    };

    socket.onmessage = (message) => {
      const data = parseRelayMessage(message.data);
      const response = data?.[2] as NostrEvent | undefined;
      if (data?.[0] === 'EVENT' && response?.kind === 23196 && verifyEvent(response)) {
        setRelayResponse(response);
        setStatus('Order confirmed by Mostro');
        socket.close();
      }
    };

    socket.onerror = () => {
      setStatus('Relay connection error');
    };

    return event.id;
  };

  return { sendOrder, status, latestOrder, relayResponse };
}

export function MostroOrderStatus({ status }: { status: string | null }) {
  return (
    <div className="text-sm text-center text-white font-mono mt-2">
      {status && <p>Status: {status}</p>}
    </div>
  );
}

export function MostroOrderPreview({ order }: { order: NostrEvent | null }) {
  if (!order) return null;

  return (
    <div className="mt-6 p-4 bg-neutral-950 border border-neutral-700 rounded text-sm text-white font-mono">
      <p className="text-lime-400 font-bold mb-2">Latest Order Preview</p>
      <pre className="whitespace-pre-wrap break-words">{JSON.stringify(order, null, 2)}</pre>
    </div>
  );
}

export function MostroRelayResponse({ response }: { response: NostrEvent | null }) {
  if (!response) return null;

  return (
    <div className="mt-4 p-4 bg-neutral-900 border border-neutral-700 rounded text-sm text-white font-mono">
      <p className="text-blue-400 font-bold mb-2">Mostro Relay Response</p>
      <pre className="whitespace-pre-wrap break-words">{JSON.stringify(response, null, 2)}</pre>
    </div>
  );
}
