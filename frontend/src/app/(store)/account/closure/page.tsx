import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { AccountClosure } from '../../../../account/AccountClosure';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('closure');
  return { title: t('title') };
}

export default function AccountClosurePage() {
  return <main className="container page"><AccountClosure /></main>;
}
