import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { TrackedOrderView } from '../../../../orders/GuestTracking';

/** The title is generic: the Tracking Number never reaches the document title. */
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('orders');
  return { title: t('detailTitle'), robots: { index: false, follow: false } };
}

/** `/track/order`: the Order this browser's guest access cookie opens, read in the browser on every arrival. */
export default function TrackedOrderPage() {
  return <main className="container page"><TrackedOrderView /></main>;
}
