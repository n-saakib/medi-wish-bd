import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { CheckoutView } from '../../../checkout/CheckoutView';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('checkout');
  return { title: t('title'), robots: { index: false, follow: false } };
}

/** `/checkout`: the cart lives in the browser tab or the account, so the server renders only the loading state. */
export default function CheckoutPage() {
  return <CheckoutView />;
}
