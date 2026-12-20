'use client';

import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { localeCookie, localeCookieMaxAgeSeconds, type Locale } from '../i18n/locale';

/**
 * The language switch, one in every header: a single button that names the other language in its own script (`English`
 * on a Bangla page, `বাংলা` on an English one). The visible text, tagged with its own `lang`, is the accessible name, so it
 * has no `aria-label` and no pressed state: it is an action, not a toggle. A click writes the `NEXT_LOCALE` cookie and
 * refreshes the page in place.
 */
export function LanguageSwitch() {
  const t = useTranslations('language');
  const router = useRouter();
  const target: Locale = useLocale() === 'bn' ? 'en' : 'bn';

  function choose() {
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${localeCookie}=${target}; Path=/; Max-Age=${localeCookieMaxAgeSeconds}; SameSite=Lax${secure}`;
    router.refresh();
  }

  return (
    <button className="btn btn-ghost" type="button" onClick={choose}>
      <span lang={target}>{t(target === 'bn' ? 'switchToBangla' : 'switchToEnglish')}</span>
    </button>
  );
}
