import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { TrackOrder } from '../../../orders/GuestTracking';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('tracking');
  return { title: t('title'), robots: { index: false, follow: false } };
}

/** `/track`: the guest's Tracking Number and password form; the page renders no Order data on the server. */
export default function TrackPage() {
  return <main className="container page"><TrackOrder /></main>;
}
