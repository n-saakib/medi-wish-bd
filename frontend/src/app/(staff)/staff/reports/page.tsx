import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ReportsView } from '../../../../reports/ReportsView';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('staffReports');
  return { title: t('title'), robots: { index: false, follow: false } };
}

export default function StaffReportsPage() {
  return <main className="container page stack"><ReportsView /></main>;
}
