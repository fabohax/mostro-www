import '@/styles/globals.css';
import type { AppProps } from 'next/app';
import Router from 'next/router';
import { useEffect, useState } from 'react';
import { LoadingScreen } from '@/components/ui/spinner';

export default function MyApp({ Component, pageProps }: AppProps) {
  const [isRouteLoading, setIsRouteLoading] = useState(false);

  useEffect(() => {
    const start = () => setIsRouteLoading(true);
    const stop = () => setIsRouteLoading(false);

    Router.events.on('routeChangeStart', start);
    Router.events.on('routeChangeComplete', stop);
    Router.events.on('routeChangeError', stop);

    return () => {
      Router.events.off('routeChangeStart', start);
      Router.events.off('routeChangeComplete', stop);
      Router.events.off('routeChangeError', stop);
    };
  }, []);

  return (
    <>
      {isRouteLoading && <LoadingScreen label="Loading page" />}
      <Component {...pageProps} />
    </>
  );
}
