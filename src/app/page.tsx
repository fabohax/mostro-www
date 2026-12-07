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
import Image from 'next/image';
import AuthModal from '@/components/auth-modal';

const EMPTY_PAYMENT_METHODS: string[] = [];
const SATS_PER_BTC = 100_000_000;
const CUSTOM_PAYMENT_METHOD = '__custom__';
const FIAT_CURRENCY_STORAGE_KEY = 'mostro-fiat-currency';
const CURRENCY_FLAGS: Record<string, string> = {
  ARS: '🇦🇷', BOB: '🇧🇴', BRL: '🇧🇷', CLP: '🇨🇱', COP: '🇨🇴', CRC: '🇨🇷',
  DOP: '🇩🇴', USD: '🇺🇸', EUR: '🇪🇺', GTQ: '🇬🇹', HNL: '🇭🇳', MXN: '🇲🇽',
  NIO: '🇳🇮', PAB: '🇵🇦', PEN: '🇵🇪', PYG: '🇵🇾', UYU: '🇺🇾', VEF: '🇻🇪', VES: '🇻🇪',
};

function withoutFieldError(errors: Record<string, string>, field: string) {
  const next = { ...errors };
  delete next[field];
  return next;
}

interface YadioConversion {
  rate?: number;
  timestamp?: number;
}

export default function Home() {
  const router = useRouter();
  const [eventId, setEventId] = useState<string | null>(null);

  const [selectedTab, setSelectedTab] = useState('buy');
  const [currency, setCurrency] = useState('USD');
  const [currencyPreferenceLoaded, setCurrencyPreferenceLoaded] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState('');
  const [customPaymentMethod, setCustomPaymentMethod] = useState('');
  const [customPrice, setCustomPrice] = useState('');
  const [amount, setAmount] = useState('');
  const [fiatAmount, setFiatAmount] = useState('');
  const [fiatAmountEdited, setFiatAmountEdited] = useState(false);
  const [fiatPerBtc, setFiatPerBtc] = useState<number | null>(null);
  const [priceError, setPriceError] = useState<string | null>(null);
  const [isPriceLoading, setIsPriceLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const paymentGroup = paymentMethodsData.find((group) => group.currency === currency);
  const availablePaymentMethods = paymentGroup?.methods ?? EMPTY_PAYMENT_METHODS;
  const resolvedPaymentMethod = paymentMethod === CUSTOM_PAYMENT_METHOD
    ? customPaymentMethod.trim()
    : paymentMethod;
  const parsedSats = Number(amount);
  const parsedFiat = Number(fiatAmount);
  const hasSats = Number.isSafeInteger(parsedSats) && parsedSats > 0;
  const hasFiat = Number.isSafeInteger(parsedFiat) && parsedFiat > 0;
  const premium = customPrice.trim() !== '' ? Number(customPrice) : 0;
  const premiumLabel = premium > 0 ? ` +${premium}% premium` : premium < 0 ? ` ${premium}% discount` : '';
  const quoteSummary = hasFiat
    ? `${parsedFiat.toLocaleString()} ${currency}${premiumLabel}`
    : `your selected ${currency} amount${premiumLabel}`;
  const satsSummary = hasSats ? `${parsedSats.toLocaleString()} sats` : 'the estimated sats amount';
  const priceBasis = 'Using the sats and fiat amounts you entered';
  const tradeSummary = selectedTab === 'buy' ? `You’ll buy ${satsSummary} for ${quoteSummary}` : `You’ll sell ${satsSummary} for ${quoteSummary}`;

  const { sendOrder, status, latestOrder, relayResponse } = useMostroOrder()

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
    setFiatAmountEdited(false);
    setFiatAmount('');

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
    if (!fiatPerBtc || fiatAmountEdited) return;
    const sats = Number(amount);
    setFiatAmount(Number.isSafeInteger(sats) && sats > 0
      ? String(Math.round((sats / SATS_PER_BTC) * fiatPerBtc))
      : '');
  }, [amount, fiatAmountEdited, fiatPerBtc]);

  const handleOrder = async () => {
    const errors: Record<string, string> = {};
    if (!Number.isSafeInteger(parsedSats) || parsedSats <= 0) errors.amount = 'Enter a whole number of sats greater than zero.';
    if (!Number.isSafeInteger(parsedFiat) || parsedFiat <= 0) errors.fiatAmount = `Enter a whole number of ${currency} greater than zero.`;
    if (!resolvedPaymentMethod) errors.paymentMethod = paymentMethod === CUSTOM_PAYMENT_METHOD ? 'Enter a payment method to continue.' : 'Choose a payment method or select Custom.';
    if (!Number.isFinite(premium) || premium < -100 || premium > 100) errors.premium = 'Enter a value from -100% to 100%.';
    setFieldErrors(errors);
    if (Object.keys(errors).length) return;

    const session = getAuthSession();
    const npub = session?.npub;
    if (!npub || !session?.publicKey) {
      setIsAuthOpen(true);
      return;
    }
    const parsedAmount = Number(amount);
    const parsedFiatAmount = Number(fiatAmount);
    const parsedPremium = customPrice.trim() !== '' ? Number(customPrice) : 0;
    const order: OrderPayload = {
      type: selectedTab as 'buy' | 'sell',
      amount: parsedAmount,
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
    <div className="rounded-xl border border-neutral-700 bg-neutral-800 px-2 py-3 text-white">
      <label htmlFor="order-sats" className="mb-2 block px-3 text-left text-xs font-semibold tracking-normal text-neutral-300">Bitcoin amount (sats)</label>
      <div className="grid min-h-16 grid-cols-[minmax(0,3fr)_minmax(5.5rem,1fr)] text-center sm:min-h-20">
      <Input
        id="order-sats"
        type="number"
        min="1"
        step="1"
        placeholder="100 000"
        value={amount}
        aria-invalid={Boolean(fieldErrors.amount)}
        aria-describedby={fieldErrors.amount ? 'order-sats-error' : undefined}
        onChange={(e) => {
          setFieldErrors((current) => withoutFieldError(current, 'amount'));
          setFiatAmountEdited(false);
          setAmount(e.target.value);
        }}
        className="h-full min-w-0 border-none bg-transparent px-2 text-2xl font-semibold text-white placeholder:text-neutral-500 sm:px-5 sm:text-4xl md:text-5xl"
      />
      <div className="flex items-center justify-center gap-1 text-base font-semibold sm:text-xl">
        <span>SAT</span>
        <Image src="/bitcoin.svg" alt="Bitcoin" width={22} height={22} className="size-5 sm:size-6" />
      </div>
      </div>
      {fieldErrors.amount && <p id="order-sats-error" className="mt-2 px-3 text-left text-xs text-red-300" role="alert">{fieldErrors.amount}</p>}
    </div>
  );

  const fiatField = (
    <div className="rounded-xl border border-neutral-700 bg-neutral-800 px-2 py-3 text-white">
      <label htmlFor="order-fiat" className="mb-2 block px-3 text-left text-xs font-semibold tracking-normal text-neutral-300">Amount in {currency}</label>
      <div className="grid min-h-16 grid-cols-[minmax(0,3fr)_minmax(5.5rem,1fr)] text-center sm:min-h-20">
      <Input
        id="order-fiat"
        type="number"
        min="1"
        step="1"
        placeholder="Fiat amount"
        value={fiatAmount}
        aria-invalid={Boolean(fieldErrors.fiatAmount)}
        aria-describedby={fieldErrors.fiatAmount ? 'order-fiat-error' : undefined}
        onChange={(e) => {
          setFieldErrors((current) => withoutFieldError(current, 'fiatAmount'));
          setFiatAmountEdited(true);
          setFiatAmount(e.target.value);
        }}
        className="h-full min-w-0 border-none bg-transparent px-2 text-2xl font-semibold text-white placeholder:text-neutral-500 sm:px-5 sm:text-4xl md:text-5xl"
      />
      <div className="flex items-center justify-center gap-1 text-base font-semibold sm:text-xl">
        <span>{currency}</span>
        <span role="img" aria-label={`${currency} country flag`} className="text-lg leading-none">{CURRENCY_FLAGS[currency] ?? '🌐'}</span>
      </div>
      </div>
      {fieldErrors.fiatAmount && <p id="order-fiat-error" className="mt-2 px-3 text-left text-xs text-red-300" role="alert">{fieldErrors.fiatAmount}</p>}
    </div>
  );

  return (
    <div className="min-h-screen bg-[#151515] text-white font-mono">
      <Header />
      <AuthModal
        open={isAuthOpen}
        onClose={() => setIsAuthOpen(false)}
        onAuthenticated={() => setIsAuthOpen(false)}
      />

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

          {satsField}
          {fiatField}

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

            <label htmlFor="order-currency" className="flex items-center gap-2 text-xs text-neutral-300">Currency
            <Select value={currency} onValueChange={(value) => {
              setCurrency(value);
              setFieldErrors((current) => withoutFieldError(current, 'fiatAmount'));
            }}>
              <SelectTrigger id="order-currency" aria-label="Fiat currency" className="bg-transparent text-white px-2">
                <SelectValue placeholder="Currency" />
              </SelectTrigger>
              <SelectContent className="bg-neutral-900 border border-neutral-700 text-white">
                {currenciesData.map((cur) => (
                  <SelectItem key={cur} value={cur} className="text-white focus:bg-neutral-800 focus:text-white">{cur}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            </label>
          </div>

          <div>
          <label htmlFor="order-premium" className="mb-1 block text-xs text-neutral-300">Premium or discount (%) <span className="text-neutral-500">Optional</span></label>
          <Input
              id="order-premium"
              type="number"
              min="-100"
              max="100"
              step="any"
              placeholder="Premium or discount % (optional)"
              value={customPrice}
              aria-invalid={Boolean(fieldErrors.premium)}
              aria-describedby={fieldErrors.premium ? 'order-premium-error' : undefined}
              onChange={(e) => {
                setCustomPrice(e.target.value);
                setFieldErrors((current) => withoutFieldError(current, 'premium'));
              }}
              className="h-14 w-full rounded-lg border border-neutral-700 bg-neutral-800 px-5 text-base text-white placeholder:text-neutral-500"
          />
          {fieldErrors.premium && <p id="order-premium-error" className="mt-1 text-xs text-red-300" role="alert">{fieldErrors.premium}</p>}
          </div>

          <div>
          <label htmlFor="order-payment-method" className="mb-1 block text-xs text-neutral-300">Payment method</label>
          <Select
            value={paymentMethod}
            onValueChange={(method) => {
              setPaymentMethod(method);
              setFieldErrors((current) => withoutFieldError(current, 'paymentMethod'));
              if (method !== CUSTOM_PAYMENT_METHOD) setCustomPaymentMethod('');
            }}
          >
            <SelectTrigger id="order-payment-method" aria-label="Payment method" aria-invalid={Boolean(fieldErrors.paymentMethod)} aria-describedby={fieldErrors.paymentMethod ? 'order-payment-error' : undefined} className="h-14 w-full border border-neutral-700 bg-neutral-800 px-5 text-base text-white">
              <SelectValue placeholder={`▼ PAYMENT METHOD${paymentGroup ? ` · ${paymentGroup.country.toUpperCase()}` : ''}`} />
            </SelectTrigger>
            <SelectContent className="border-neutral-700 bg-neutral-900 text-white">
              {availablePaymentMethods.map((method) => (
                <SelectItem key={method} value={method} className="text-white focus:bg-neutral-800 focus:text-white">{method}</SelectItem>
              ))}
              <SelectItem value={CUSTOM_PAYMENT_METHOD} className="text-white focus:bg-neutral-800 focus:text-white">Custom</SelectItem>
            </SelectContent>
          </Select>
          {fieldErrors.paymentMethod && <p id="order-payment-error" className="mt-1 text-xs text-red-300" role="alert">{fieldErrors.paymentMethod}</p>}

          {paymentMethod === CUSTOM_PAYMENT_METHOD && (
            <div className="mt-3">
            <label htmlFor="custom-payment-method" className="mb-1 block text-xs text-neutral-300">Custom payment method</label>
            <Input
              id="custom-payment-method"
              type="text"
              maxLength={100}
              placeholder="Enter a specific payment method"
              value={customPaymentMethod}
              onChange={(event) => {
                setCustomPaymentMethod(event.target.value);
                setFieldErrors((current) => withoutFieldError(current, 'paymentMethod'));
              }}
              className="h-14 w-full rounded-lg border border-neutral-700 bg-neutral-800 px-5 text-base text-white placeholder:text-neutral-500"
              autoFocus
            />
            </div>
          )}
          </div>

          <div aria-live="polite" className="space-y-1 rounded-lg border border-lime-500/40 bg-lime-500/5 px-4 py-3 text-sm">
            <p className="font-semibold text-white">{tradeSummary}</p>
            <p className="text-neutral-300">via {resolvedPaymentMethod || 'your selected payment method'}</p>
            <p className="text-xs font-medium uppercase tracking-wide text-lime-400">{priceBasis}</p>
            {hasSats && hasFiat && parsedSats > 0 && parsedFiat > 0 && (
              <p className="text-xs text-neutral-400">Entered ratio: {(parsedFiat / (parsedSats / SATS_PER_BTC)).toLocaleString(undefined, { maximumFractionDigits: 2 })} {currency}/BTC</p>
            )}
          </div>

          {!fiatPerBtc && !isPriceLoading && (
            <p role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/5 px-4 py-3 text-sm text-amber-200">
              {priceError ?? `The live ${currency}/BTC price is unavailable.`} The fiat amount can’t be prefilled from the market right now. Enter it manually; your sats amount stays unchanged, and you can still place the order.
            </p>
          )}

          <Button
            onClick={handleOrder}
            disabled={isSubmitting}
            className="h-16 w-full cursor-pointer bg-lime-500 text-lg font-bold tracking-wide text-white hover:bg-lime-600"
          >
            {isSubmitting ? (
              <span className="flex items-center gap-2"><Spinner className="text-white" label="Submitting order" /> SUBMITTING…</span>
            ) : `Create ${selectedTab} order`}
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
