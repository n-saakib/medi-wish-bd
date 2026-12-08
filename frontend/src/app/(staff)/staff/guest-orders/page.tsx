import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { GuestOrderList } from '../../../../staffOrders/GuestOrderList';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('staffGuestOrders');
  return { title: t('title'), robots: { index: false, follow: false } };
}

export default function StaffGuestOrdersPage() {
  return <main className="container page stack guest-orders"><GuestOrderList /></main>;
}
