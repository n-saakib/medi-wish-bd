import { cookies } from 'next/headers';
import { getRequestConfig } from 'next-intl/server';
import { localeCookie, resolveLocale } from './locale';

/**
 * The language comes from the `NEXT_LOCALE` cookie, then the test-only `MEDI_WISH_DEFAULT_LOCALE` pin, then Bangla. The
 * catalog of the chosen language is served as it is: a missing key shows its path, never English.
 */
export default getRequestConfig(async () => {
  const locale = resolveLocale((await cookies()).get(localeCookie)?.value, process.env.MEDI_WISH_DEFAULT_LOCALE);
  return {
    locale,
    messages: locale === 'bn'
      ? (await import('../../messages/bn.json')).default
      : (await import('../../messages/en.json')).default,
  };
});
