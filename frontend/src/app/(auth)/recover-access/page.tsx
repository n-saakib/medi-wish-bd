import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { AccountRecoveryForm } from '../../../auth/AccountRecoveryForm';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('recoverAccess');
  return { title: t('title') };
}

export default function RecoverAccessPage() {
  return <AccountRecoveryForm />;
}
