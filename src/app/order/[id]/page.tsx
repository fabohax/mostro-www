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
        setOrder(relayOrder);
        socket.close();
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

  return (
    <div className="min-h-screen bg-black text-white font-mono">
      <Header />
      <div className="max-w-2xl mx-auto">
        <h1 className="text-2xl font-bold mb-6 break-words">
          Order <br />
          <span className="text-sm">#{id}</span>
        </h1>

        {!order && loadState === 'empty' && (
          <p className="text-gray-400">No matching order found. Please try again later.</p>
        )}

        {!order && (loadState === 'connecting' || loadState === 'loading') && (
          <div className="flex items-center gap-3 text-gray-400">
            <Spinner label={loadState === 'connecting' ? 'Connecting to relay' : 'Loading order'} />
            <p>{loadState === 'connecting' ? 'Connecting to relay…' : 'Loading order…'}</p>
          </div>
        )}

        {!order && loadState === 'error' && (
          <p className="text-red-500">Unable to connect to the relay.</p>
        )}

        {order ? (
          <>
            <Card className="bg-neutral-900 border border-neutral-700 mb-4">
              <CardContent className="p-4 space-y-2">
                <p><strong>Pubkey:</strong> {order.pubkey}</p>
                <p><strong>Created At:</strong> {new Date(order.created_at * 1000).toLocaleString()}</p>
                <p><strong>Tags:</strong> {JSON.stringify(order.tags)}</p>
                <p><strong>Signature:</strong> {order.sig}</p>
              </CardContent>
            </Card>

            <div className="bg-neutral-950 border border-neutral-700 p-4 rounded">
              <p className="text-lime-400 font-bold mb-2">Raw Order JSON:</p>
              <pre className="text-sm text-white whitespace-pre-wrap break-words">
                {JSON.stringify(order, null, 2)}
              </pre>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
