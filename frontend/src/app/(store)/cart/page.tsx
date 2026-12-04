import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { CartView } from '../../../cart/CartView';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('cart');
  return { title: t('title'), robots: { index: false, follow: false } };
}

/** `/cart`: the guest cart lives in the browser tab, so the server renders only the loading state. */
export default function CartPage() {
  return <CartView />;
}
