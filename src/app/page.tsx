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
import Image from 'next/image';

const EMPTY_PAYMENT_METHODS: string[] = [];
const SATS_PER_BTC = 100_000_000;
const CUSTOM_PAYMENT_METHOD = '__custom__';
const FIAT_CURRENCY_STORAGE_KEY = 'mostro-fiat-currency';
const CURRENCY_FLAGS: Record<string, string> = {
  ARS: '🇦🇷', BOB: '🇧🇴', BRL: '🇧🇷', CLP: '🇨🇱', COP: '🇨🇴', CRC: '🇨🇷',
  DOP: '🇩🇴', USD: '🇺🇸', EUR: '🇪🇺', GTQ: '🇬🇹', HNL: '🇭🇳', MXN: '🇲🇽',
  NIO: '🇳🇮', PAB: '🇵🇦', PEN: '🇵🇪', PYG: '🇵🇾', UYU: '🇺🇾', VEF: '🇻🇪', VES: '🇻🇪',
};

interface YadioConversion {
  rate?: number;
  timestamp?: number;
}

export default function Home() {
  const router = useRouter();
  const [eventId, setEventId] = useState<string | null>(null);

  const [selectedTab, setSelectedTab] = useState('buy');
  const [amountMode, setAmountMode] = useState<'sats' | 'fiat'>('sats');
  const [primaryAmountField, setPrimaryAmountField] = useState<'sats' | 'fiat'>('sats');
  const [currency, setCurrency] = useState('USD');
  const [currencyPreferenceLoaded, setCurrencyPreferenceLoaded] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState('');
  const [customPaymentMethod, setCustomPaymentMethod] = useState('');
  const [customPrice, setCustomPrice] = useState('');
  const [amount, setAmount] = useState('');
  const [fiatAmount, setFiatAmount] = useState('');
  const [fiatPerBtc, setFiatPerBtc] = useState<number | null>(null);
  const [priceError, setPriceError] = useState<string | null>(null);
  const [isPriceLoading, setIsPriceLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const paymentGroup = paymentMethodsData.find((group) => group.currency === currency);
  const availablePaymentMethods = paymentGroup?.methods ?? EMPTY_PAYMENT_METHODS;
  const resolvedPaymentMethod = paymentMethod === CUSTOM_PAYMENT_METHOD
    ? customPaymentMethod.trim()
    : paymentMethod;
  const parsedSats = Number(amount);
  const parsedFiat = Number(fiatAmount);
  const hasSats = Number.isSafeInteger(parsedSats) && parsedSats > 0;
  const hasFiat = Number.isSafeInteger(parsedFiat) && parsedFiat > 0;
  const premium = amountMode === 'fiat' && customPrice.trim() !== '' ? Number(customPrice) : 0;
  const premiumLabel = premium > 0 ? ` +${premium}% premium` : premium < 0 ? ` ${premium}% discount` : '';
  const quoteSummary = hasFiat
    ? `${parsedFiat.toLocaleString()} ${currency}${premiumLabel}`
    : `your selected ${currency} amount${premiumLabel}`;
  const satsSummary = hasSats ? `${parsedSats.toLocaleString()} sats` : 'the estimated sats amount';
  const priceBasis = amountMode === 'sats' ? 'Fixed BTC amount' : 'Market-based BTC amount';
  const tradeSummary = selectedTab === 'buy' ? `You’ll buy ${satsSummary} for ${quoteSummary}` : `You’ll sell ${satsSummary} for ${quoteSummary}`;

  const { sendOrder, status, latestOrder, relayResponse } = useMostroOrder()

  useEffect(() => {
    const npub = getAuthSession()?.npub;
    if (!npub) {
      router.push('/auth');
    }
  }, [router]);

  useEffect(() => {
    const savedCurrency = localStorage.getItem(FIAT_CURRENCY_STORAGE_KEY);
    if (savedCurrency && currenciesData.includes(savedCurrency)) {
      setCurrency(savedCurrency);
    }
    setCurrencyPreferenceLoaded(true);
  }, []);

  useEffect(() => {
    if (currencyPreferenceLoaded) {
      localStorage.setItem(FIAT_CURRENCY_STORAGE_KEY, currency);
    }
  }, [currency, currencyPreferenceLoaded]);

  useEffect(() => {
    if (paymentMethod && paymentMethod !== CUSTOM_PAYMENT_METHOD && !availablePaymentMethods.includes(paymentMethod)) {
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
    if (!resolvedPaymentMethod) {
      toast.error('Select or enter a payment method');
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
      payment_method: resolvedPaymentMethod,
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
    <div className="grid min-h-24 grid-cols-[minmax(0,3fr)_minmax(5.5rem,1fr)] rounded-xl border border-neutral-700 bg-neutral-800 px-2 py-4 text-center text-white sm:min-h-28 sm:py-6 sm:tracking-widest">
      <Input
        type="number"
        min="1"
        step="1"
        placeholder="100 000"
        value={amount}
        onChange={(e) => {
          setAmountMode('sats');
          setAmount(e.target.value);
        }}
        className="h-full min-w-0 border-none bg-transparent px-2 text-2xl font-semibold text-white outline-none ring-0 placeholder:text-neutral-500 focus-visible:ring-0 sm:px-5 sm:text-4xl md:text-5xl"
      />
      <div className="flex items-center justify-center gap-1 text-base font-semibold sm:text-xl">
        <span>SAT</span>
        <Image src="/bitcoin.svg" alt="Bitcoin" width={22} height={22} className="size-5 sm:size-6" />
      </div>
    </div>
  );

  const fiatField = (
    <div className="grid min-h-24 grid-cols-[minmax(0,3fr)_minmax(5.5rem,1fr)] rounded-xl border border-neutral-700 bg-neutral-800 px-2 py-4 text-center text-white sm:min-h-28 sm:py-6 sm:tracking-widest">
      <Input
        type="number"
        min="1"
        step="1"
        placeholder="Fiat amount"
        value={fiatAmount}
        onChange={(e) => {
          setAmountMode('fiat');
          setFiatAmount(e.target.value);
        }}
        className="h-full min-w-0 border-none bg-transparent px-2 text-2xl font-semibold text-white outline-none ring-0 placeholder:text-neutral-500 focus-visible:ring-0 sm:px-5 sm:text-4xl md:text-5xl"
      />
      <div className="flex items-center justify-center gap-1 text-base font-semibold sm:text-xl">
        <span>{currency}</span>
        <span role="img" aria-label={`${currency} country flag`} className="text-lg leading-none">{CURRENCY_FLAGS[currency] ?? '🌐'}</span>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#151515] text-white font-mono">
      <Header />

      <main className="pt-16 md:h-screen md:overflow-hidden">
        <section className="border-neutral-800 p-4 md:fixed md:bottom-0 md:left-0 md:top-16 md:flex md:w-1/2 md:overflow-y-auto md:border-r md:p-6">
          <Card className="min-h-full w-full max-w-none border border-neutral-700 bg-neutral-900 shadow-lg">
            <CardContent className="w-full space-y-4 px-3 py-4 sm:space-y-5 sm:px-5 sm:py-5 md:px-8 md:py-8">
          <Tabs defaultValue="buy" value={selectedTab} onValueChange={setSelectedTab} className="w-full">
            <TabsList className="grid h-14 w-full grid-cols-2 bg-neutral-800 p-1">
              <TabsTrigger value="buy" className={selectedTab === 'buy' ? 'cursor-pointer bg-[#fff] text-base font-bold text-foreground' : 'cursor-pointer select-none text-base font-bold text-white'}>
                BUY
              </TabsTrigger>
              <TabsTrigger value="sell" className={selectedTab === 'sell' ? 'cursor-pointer bg-white text-base font-bold text-foreground' : 'cursor-pointer select-none text-base font-bold text-white'}>
                SELL
              </TabsTrigger>
            </TabsList>
          </Tabs>

          {primaryAmountField === 'sats' ? satsField : fiatField}

          <div className="w-full">
            <Button
              type="button"
              variant="outline"
              aria-label={`Show ${primaryAmountField === 'sats' ? 'fiat' : 'satoshis'} first`}
              title={`Show ${primaryAmountField === 'sats' ? 'fiat' : 'satoshis'} first`}
              onClick={() => {
                const nextField = primaryAmountField === 'sats' ? 'fiat' : 'sats';
                setPrimaryAmountField(nextField);
                setAmountMode(nextField);
              }}
              className="h-12 w-full rounded-lg border-neutral-600 bg-neutral-800 text-white hover:bg-neutral-700 hover:text-white"
            >
              <ArrowUpDown className="size-5" />
              SWITCH INPUT CURRENCY
            </Button>
          </div>

          {primaryAmountField === 'sats' ? fiatField : satsField}

          <div className="flex min-h-14 flex-wrap items-center justify-between gap-2 rounded-lg border border-neutral-700 bg-neutral-800 px-4 py-3 text-sm text-white sm:px-5">
            <div className="text-neutral-400">
              <p>
                {isPriceLoading ? 'Loading Yadio price…' : fiatPerBtc
                  ? `1 BTC ≈ ${Math.round(fiatPerBtc).toLocaleString()} ${currency}`
                  : priceError}
              </p>
              {fiatPerBtc && !isPriceLoading && (
                <p className="mt-1 text-xs text-neutral-500">
                  1 sat ≈ {Number((fiatPerBtc / SATS_PER_BTC).toPrecision(6)).toLocaleString(undefined, { maximumSignificantDigits: 6 })} {currency}
                </p>
              )}
            </div>

            <Select value={currency} onValueChange={setCurrency}>
              <SelectTrigger className="bg-transparent text-white px-0 border-none outline-none ring-0 focus:outline-none focus:ring-0 focus-visible:ring-0">
                <SelectValue placeholder="Currency" />
              </SelectTrigger>
              <SelectContent className="bg-neutral-900 border border-neutral-700 text-white">
                {currenciesData.map((cur) => (
                  <SelectItem key={cur} value={cur} className="text-white focus:bg-neutral-800 focus:text-white">{cur}</SelectItem>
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
              className="h-14 w-full rounded-lg border border-neutral-700 bg-neutral-800 px-5 text-base text-white placeholder:text-neutral-500"
            />
          )}

          <Select
            value={paymentMethod}
            onValueChange={(method) => {
              setPaymentMethod(method);
              if (method !== CUSTOM_PAYMENT_METHOD) setCustomPaymentMethod('');
            }}
          >
            <SelectTrigger className="h-14 w-full border border-neutral-700 bg-neutral-800 px-5 text-base text-white">
              <SelectValue placeholder={`▼ PAYMENT METHOD${paymentGroup ? ` · ${paymentGroup.country.toUpperCase()}` : ''}`} />
            </SelectTrigger>
            <SelectContent className="border-neutral-700 bg-neutral-900 text-white">
              {availablePaymentMethods.map((method) => (
                <SelectItem key={method} value={method} className="text-white focus:bg-neutral-800 focus:text-white">{method}</SelectItem>
              ))}
              <SelectItem value={CUSTOM_PAYMENT_METHOD} className="text-white focus:bg-neutral-800 focus:text-white">Custom</SelectItem>
            </SelectContent>
          </Select>

          {paymentMethod === CUSTOM_PAYMENT_METHOD && (
            <Input
              type="text"
              maxLength={100}
              aria-label="Custom payment method"
              placeholder="Enter a specific payment method"
              value={customPaymentMethod}
              onChange={(event) => setCustomPaymentMethod(event.target.value)}
              className="h-14 w-full rounded-lg border border-neutral-700 bg-neutral-800 px-5 text-base text-white placeholder:text-neutral-500"
              autoFocus
            />
          )}

          <div aria-live="polite" className="space-y-1 rounded-lg border border-lime-500/40 bg-lime-500/5 px-4 py-3 text-sm">
            <p className="font-semibold text-white">{tradeSummary}</p>
            <p className="text-neutral-300">via {resolvedPaymentMethod || 'your selected payment method'}</p>
            <p className="text-xs font-medium uppercase tracking-wide text-lime-400">{priceBasis}</p>
            {amountMode === 'fiat' && fiatPerBtc && hasFiat && (
              <p className="text-xs text-neutral-400">Estimated at {Math.round((parsedFiat / fiatPerBtc) * SATS_PER_BTC).toLocaleString()} sats from the live BTC price</p>
            )}
          </div>

          <Button
            onClick={handleOrder}
            disabled={isSubmitting || isPriceLoading || !fiatPerBtc}
            className="h-16 w-full cursor-pointer bg-lime-500 text-lg font-bold tracking-wide text-white hover:bg-lime-600"
          >
            {isSubmitting ? (
              <span className="flex items-center gap-2"><Spinner className="text-white" label="Submitting order" /> SUBMITTING…</span>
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
          </Card>
        </section>

        <section className="border-t border-neutral-800 md:ml-[50%] md:h-[calc(100vh-4rem)] md:overflow-y-auto md:border-t-0">
          <CurrentOrders />
        </section>
      </main>
    </div>
  );
}
