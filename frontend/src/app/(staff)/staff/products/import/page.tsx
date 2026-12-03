import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { CatalogImport } from '../../../../../catalog/CatalogImport';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('catalogImport');
  return { title: t('title') };
}
export default function CatalogImportPage() { return <CatalogImport />; }
