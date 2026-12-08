import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { OrderHistory } from '../../../../orders/OrderHistory';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('orders');
  return { title: t('title'), robots: { index: false, follow: false } };
}

export default function OrdersPage() {
  return <main className="container page"><OrderHistory /></main>;
}
