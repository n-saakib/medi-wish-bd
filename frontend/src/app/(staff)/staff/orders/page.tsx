import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { StaffOrderList } from '../../../../staffOrders/StaffOrderList';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('staffOrders');
  return { title: t('title'), robots: { index: false, follow: false } };
}

export default function StaffOrdersPage() {
  return <main className="container page stack"><StaffOrderList /></main>;
}