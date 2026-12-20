import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flattenCatalog, readCatalogFile, type Catalog } from './messageCatalogs';

/*
 * Ticket 65 U-F10: the page title and description come from the active catalog. `generateMetadata` of a few pages runs in
 * `bn` and then `en` over the real catalogs, with `next-intl/server` reduced to a catalog lookup for the active locale.
 * Red until T3 (the real translation; the T2 scaffold is a copy of English and could not tell the two apart) and until
 * T2 creates `messages/bn.json` at all.
 */

const active = vi.hoisted(() => ({ locale: 'bn' as 'bn' | 'en' }));
const loaded = vi.hoisted(() => ({ read: null as ((locale: 'bn' | 'en') => Record<string, unknown> | null) | null }));

vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({ connection: async () => {} }));
vi.mock('next-intl/server', () => ({
  getLocale: async () => active.locale,
  getTranslations: async (namespace: string) => (key: string) => {
    const catalog = loaded.read?.(active.locale);
    if (!catalog) throw new Error(`messages/${active.locale}.json does not exist yet`);
    const value = (catalog[namespace] as Record<string, unknown> | undefined)?.[key];
    if (typeof value !== 'string') throw new Error(`No ${active.locale} message ${namespace}.${key}`);
    return value;
  },
  getMessages: async () => loaded.read?.(active.locale),
}));
loaded.read = (locale) => readCatalogFile(locale);

type Page = { generateMetadata: () => Promise<{ title?: unknown; description?: unknown }> };
const pages: { name: string; load: () => Promise<Page>; namespace: string; titleKey: string; description?: string }[] = [
  { name: 'root layout', load: () => import('../src/app/layout'), namespace: 'metadata', titleKey: 'title', description: 'description' },
  { name: 'sign-in', load: () => import('../src/app/(auth)/sign-in/page'), namespace: 'signIn', titleKey: 'title' },
  { name: 'cart', load: () => import('../src/app/(store)/cart/page'), namespace: 'cart', titleKey: 'title' },
  { name: 'staff orders', load: () => import('../src/app/(staff)/staff/orders/page'), namespace: 'staffOrders', titleKey: 'title' },
  { name: 'delivery', load: () => import('../src/app/(delivery)/delivery/page'), namespace: 'delivery', titleKey: 'title' },
];

const textOf = (title: unknown) => typeof title === 'string' ? title : (title as { default?: string } | undefined)?.default;
const catalogValue = (catalog: Catalog, namespace: string, key: string) => flattenCatalog(catalog).get(`${namespace}.${key}`);

describe('U-F10 metadata follows the active catalog', () => {
  beforeEach(() => { active.locale = 'bn'; });

  for (const page of pages) {
    it(`${page.name}: Bangla title${page.description ? ' and description' : ''} in bn, English in en`, async () => {
      const en = readCatalogFile('en') as Catalog;
      const bn = readCatalogFile('bn');
      if (!bn) throw new Error('messages/bn.json does not exist yet: T2 adds the scaffold and T3 the full translation');
      const { generateMetadata } = await page.load();

      active.locale = 'bn';
      const inBangla = await generateMetadata();
      expect(textOf(inBangla.title)).toBe(catalogValue(bn, page.namespace, page.titleKey));
      if (page.description) expect(inBangla.description).toBe(catalogValue(bn, page.namespace, page.description));

      active.locale = 'en';
      const inEnglish = await generateMetadata();
      expect(textOf(inEnglish.title)).toBe(catalogValue(en, page.namespace, page.titleKey));
      if (page.description) expect(inEnglish.description).toBe(catalogValue(en, page.namespace, page.description));

      // The two locales differ for a page whose title is not the brand alone (the T2 scaffold copy fails here by design).
      if (page.namespace !== 'metadata') expect(textOf(inBangla.title)).not.toBe(textOf(inEnglish.title));
      else expect(inBangla.description).not.toBe(inEnglish.description);
      expect(textOf(inBangla.title)).toMatch(/[\u0980-\u09FF]|^Medi Wish$/);
    });
  }
});
