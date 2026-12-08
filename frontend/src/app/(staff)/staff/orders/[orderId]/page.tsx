import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { StaffOrderDetail } from '../../../../../staffOrders/StaffOrderDetail';

/** The title is generic: the Tracking Number never reaches the document title. */
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('staffOrders');
  return { title: t('detailTitle'), robots: { index: false, follow: false } };
}

export default function StaffOrderDetailPage() {
  return <main className="container page narrow stack"><StaffOrderDetail /></main>;
}