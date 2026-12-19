import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { DashboardView } from '../../../../dashboard/DashboardView';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('staffDashboard');
  return { title: t('title'), robots: { index: false, follow: false } };
}

export default function StaffDashboardPage() {
  return <main className="container page stack"><DashboardView /></main>;
}
