import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { OrderDetail } from '../../../../../orders/OrderDetail';

/** The title is generic: the Tracking Number never reaches the document title. */
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('orders');
  return { title: t('detailTitle'), robots: { index: false, follow: false } };
}

export default function OrderDetailPage() {
  return <main className="container page narrow stack"><OrderDetail /></main>;
}
