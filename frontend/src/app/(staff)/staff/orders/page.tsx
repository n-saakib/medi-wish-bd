import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { staffOrderFilterParam } from '../../../../lib/staffOrders';
import { StaffOrderList } from '../../../../staffOrders/StaffOrderList';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('staffOrders');
  return { title: t('title'), robots: { index: false, follow: false } };
}

/** Reading `searchParams` makes the page dynamic: `?tab=` (the Dashboard's drill-down) selects the first tab (Ticket 48 D16). */
export default async function StaffOrdersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { tab } = await searchParams;
  return <main className="container page stack"><StaffOrderList initialFilter={staffOrderFilterParam(tab)} /></main>;
}
