import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { categoriesOrNull } from '../../../storefront/loaders';
import { SearchResults } from '../../../storefront/SearchResults';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('search');
  return { title: t('title'), robots: { index: false, follow: false } };
}

/** `/search`: always this exact URL. The search state lives in the browser; the server only lists the categories. */
export default async function SearchPage() {
  return <SearchResults categories={(await categoriesOrNull()) ?? []} />;
}
