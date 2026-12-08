import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { StoreSettings } from '../../../../admin/StoreSettings';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('storeSettings');
  return { title: t('pageTitle') };
}
export default function AdminSettingsPage() {
  return <StoreSettings />;
}
