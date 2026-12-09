import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { DeliveryOrderList } from '../../../delivery/DeliveryOrderList';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('delivery');
  return { title: t('title'), robots: { index: false, follow: false } };
}

export default function DeliveryPage() {
  return <main className="delivery-wrap stack"><DeliveryOrderList /></main>;
}
