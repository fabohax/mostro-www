'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import Header from '@/components/header';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useMostroOrder, MostroOrderStatus, MostroOrderPreview, MostroRelayResponse, OrderPayload } from '@/hooks/useMostroOrder'
import { toast } from 'sonner';
import currenciesData from '@/data/currencies.json';
import paymentMethodsData from '@/data/payment_methods.json';
import CurrentOrders from '@/components/currentOrders'
import { getAuthSession } from '@/lib/authStorage';
import { Spinner } from '@/components/ui/spinner';
import { ArrowUpDown } from 'lucide-react';

const EMPTY_PAYMENT_METHODS: string[] = [];
const SATS_PER_BTC = 100_000_000;

interface YadioConversion {
  rate?: number;
  timestamp?: number;
}

export default function Home() {
  const router = useRouter();
  const [eventId, setEventId] = useState<string | null>(null);

  const [selectedTab, setSelectedTab] = useState('buy');
  const [amountMode, setAmountMode] = useState<'sats' | 'fiat'>('sats');
  const [currency, setCurrency] = useState('ARS');
  const [paymentMethod, setPaymentMethod] = useState('');
  const [customPrice, setCustomPrice] = useState('');
  const [amount, setAmount] = useState('');
  const [fiatAmount, setFiatAmount] = useState('');
  const [fiatPerBtc, setFiatPerBtc] = useState<number | null>(null);
  const [priceError, setPriceError] = useState<string | null>(null);
  const [isPriceLoading, setIsPriceLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const paymentGroup = paymentMethodsData.find((group) => group.currency === currency);
  const availablePaymentMethods = paymentGroup?.methods ?? EMPTY_PAYMENT_METHODS;

  const { sendOrder, status, latestOrder, relayResponse } = useMostroOrder()

  useEffect(() => {
    const npub = getAuthSession()?.npub;
    if (!npub) {
      router.push('/auth');
    }
  }, [router]);

  useEffect(() => {
    if (paymentMethod && !availablePaymentMethods.includes(paymentMethod)) {
      setPaymentMethod('');
    }
  }, [availablePaymentMethods, paymentMethod]);

  useEffect(() => {
    const controller = new AbortController();

    async function loadPrice() {
      setIsPriceLoading(true);
      setPriceError(null);
      setFiatPerBtc(null);
      try {
        const response = await fetch(`https://api.yadio.io/convert/1/BTC/${encodeURIComponent(currency)}`, {
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(`Yadio returned ${response.status}`);
        const conversion = await response.json() as YadioConversion;
        if (!Number.isFinite(conversion.rate) || conversion.rate! <= 0) {
          throw new Error('Yadio returned an invalid rate');
        }
        setFiatPerBtc(conversion.rate!);
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        setFiatPerBtc(null);
        setPriceError('Current Yadio price is unavailable');
      } finally {
        if (!controller.signal.aborted) setIsPriceLoading(false);
      }
    }

    void loadPrice();
    return () => controller.abort();
  }, [currency]);

  useEffect(() => {
    if (!fiatPerBtc) return;

    if (amountMode === 'sats') {
      const sats = Number(amount);
      setFiatAmount(Number.isSafeInteger(sats) && sats > 0
        ? String(Math.round((sats / SATS_PER_BTC) * fiatPerBtc))
        : '');
    } else {
      const fiat = Number(fiatAmount);
      setAmount(Number.isSafeInteger(fiat) && fiat > 0
        ? String(Math.round((fiat / fiatPerBtc) * SATS_PER_BTC))
        : '');
    }
  }, [amount, amountMode, fiatAmount, fiatPerBtc]);

  const handleOrder = async () => {
    const session = getAuthSession();
    const npub = session?.npub;
    const privkey = session?.privateKey;

    if (!npub || !privkey) {
      toast.error('You must be logged in to place an order');
      return;
    }
    if (!fiatPerBtc) {
      toast.error(priceError ?? 'Wait for the current Yadio price');
      return;
    }

    const parsedAmount = Number(amount);
    const parsedFiatAmount = Number(fiatAmount);
    const parsedPremium = amountMode === 'fiat' && customPrice.trim() !== '' ? Number(customPrice) : 0;
    if (!Number.isSafeInteger(parsedAmount) || parsedAmount <= 0) {
      toast.error('Enter a valid positive sat amount');
      return;
    }
    if (!Number.isSafeInteger(parsedFiatAmount) || parsedFiatAmount <= 0) {
      toast.error('Enter a valid positive fiat amount');
      return;
    }
    if (!paymentMethod) {
      toast.error('Select a payment method');
      return;
    }
    if (!Number.isFinite(parsedPremium) || parsedPremium < -100 || parsedPremium > 100) {
      toast.error('Premium must be between -100% and 100%');
      return;
    }

    const order: OrderPayload = {
      type: selectedTab as 'buy' | 'sell',
      amount: amountMode === 'sats' ? parsedAmount : 0,
      fiat_code: currency,
      fiat_amount: parsedFiatAmount,
      payment_method: paymentMethod,
      premium: parsedPremium
    };

    console.log('Sending order:', order);

    try {
      setIsSubmitting(true);
      const newEventId = await sendOrder(order);

      setEventId(newEventId);
      toast.success('Order created', {
        description: 'Mostro confirmed your order',
        className: 'bg-black border border-lime-400 text-white'
      });

      sessionStorage.setItem('currentOrder', JSON.stringify(order));

      router.push(`/order/${encodeURIComponent(newEventId)}`);

    } catch (error) {
      console.error('Order error:', error);
      toast.error('Failed to create order', {
        description: error instanceof Error ? error.message : 'Please try again',
      });
      setIsSubmitting(false);
    }
  };

  const satsField = (
    <div className="grid grid-cols-4 text-white text-center tracking-widest py-5 border border-neutral-700 rounded-lg bg-neutral-800">
      <Input
        type="number"
        min="1"
        step="1"
        placeholder="100 000"
        value={amount}
        readOnly={amountMode !== 'sats'}
        onChange={(e) => setAmount(e.target.value)}
        className="col-span-3 bg-transparent border-none text-4xl outline-none ring-0 focus-visible:ring-0 read-only:text-neutral-400"
      />
      <div className="flex items-center justify-center text-xl">SAT</div>
    </div>
  );

  const fiatField = (
    <div className="grid grid-cols-4 text-white text-center tracking-widest py-5 border border-neutral-700 rounded-lg bg-neutral-800">
      <Input
        type="number"
        min="1"
        step="1"
        placeholder="Fiat amount"
        value={fiatAmount}
        readOnly={amountMode !== 'fiat'}
        onChange={(e) => setFiatAmount(e.target.value)}
        className="col-span-3 bg-transparent border-none text-4xl outline-none ring-0 focus-visible:ring-0 read-only:text-neutral-400"
      />
      <div className="flex items-center justify-center text-xl">{currency}</div>
    </div>
  );

  return (
    <div className="h-full bg-[#151515] text-white p-0 font-mono space-y-6 py-20">
      <Header />

      <Card className="bg-neutral-900 border border-neutral-700 max-w-md mx-auto shadow-lg my-8">
        <CardContent className="px-6 space-y-4 py-6">
          <Tabs defaultValue="buy" value={selectedTab} onValueChange={setSelectedTab} className="w-full">
            <TabsList className="grid grid-cols-2 bg-neutral-800 w-full">
              <TabsTrigger value="buy" className={selectedTab === 'buy' ? 'bg-[#fff] text-foreground cursor-pointer' : 'text-white cursor-pointer select-none'}>
                BUY
              </TabsTrigger>
              <TabsTrigger value="sell" className={selectedTab === 'sell' ? 'bg-white text-foreground cursor-pointer' : 'text-white cursor-pointer select-none'}>
                SELL
              </TabsTrigger>
            </TabsList>
          </Tabs>

          {amountMode === 'sats' ? satsField : fiatField}

          <div className="flex items-center gap-3">
            <div className="h-px flex-1 bg-neutral-700" />
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label={`Enter ${amountMode === 'sats' ? 'fiat' : 'satoshis'} first`}
              title={`Enter ${amountMode === 'sats' ? 'fiat' : 'satoshis'} first`}
              onClick={() => setAmountMode((mode) => mode === 'sats' ? 'fiat' : 'sats')}
              className="rounded-full border-neutral-600 bg-neutral-800 text-lime-400 hover:bg-neutral-700 hover:text-lime-300"
            >
              <ArrowUpDown className="size-4" />
            </Button>
            <div className="h-px flex-1 bg-neutral-700" />
          </div>

          {amountMode === 'sats' ? fiatField : satsField}

          <div className="flex justify-between items-center text-white text-sm border border-neutral-700 rounded-md px-4 py-2 bg-neutral-800">
            <span className="text-neutral-400">
              {isPriceLoading ? 'Loading Yadio price…' : fiatPerBtc
                ? `1 BTC ≈ ${Math.round(fiatPerBtc).toLocaleString()} ${currency}`
                : priceError}
            </span>

            <Select value={currency} onValueChange={setCurrency}>
              <SelectTrigger className="bg-transparent text-white px-0 border-none outline-none ring-0 focus:outline-none focus:ring-0 focus-visible:ring-0">
                <SelectValue placeholder="Currency" />
              </SelectTrigger>
              <SelectContent className="bg-neutral-900 border border-neutral-700 text-white">
                {currenciesData.map((cur) => (
                  <SelectItem key={cur} value={cur}>{cur}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {amountMode === 'fiat' && (
            <Input
              type="number"
              placeholder="Premium or discount % (optional)"
              value={customPrice}
              onChange={(e) => setCustomPrice(e.target.value)}
              className="w-full bg-neutral-800 border border-neutral-700 text-white px-4 py-2 rounded-md"
            />
          )}

          <Select value={paymentMethod} onValueChange={setPaymentMethod} disabled={availablePaymentMethods.length === 0}>
            <SelectTrigger className="w-full bg-neutral-800 border border-neutral-700 text-white">
              <SelectValue placeholder={`▼ PAYMENT METHOD${paymentGroup ? ` · ${paymentGroup.country.toUpperCase()}` : ''}`} />
            </SelectTrigger>
            <SelectContent className="bg-neutral-900 border-neutral-700 text-white">
              {availablePaymentMethods.map((method) => (
                <SelectItem key={method} value={method}>{method}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Button
            onClick={handleOrder}
            disabled={isSubmitting || isPriceLoading || !fiatPerBtc}
            className="w-full bg-lime-500 hover:bg-lime-600 text-black font-bold tracking-wide py-6 cursor-pointer"
          >
            {isSubmitting ? (
              <span className="flex items-center gap-2"><Spinner className="text-black" label="Submitting order" /> SUBMITTING…</span>
            ) : 'ORDER'}
          </Button>

          {eventId && (
            <div className="text-xs text-center break-all text-gray-400">
              ID: <a href={`/order/${eventId}`} className="underline text-lime-400">{eventId}</a>
            </div>
          )}

          <MostroOrderStatus status={status} />
          <MostroOrderPreview order={latestOrder} />
          <MostroRelayResponse response={relayResponse} />
        </CardContent>
        <div>
          <CurrentOrders />
        </div>
      </Card>
    </div>
  );
}
