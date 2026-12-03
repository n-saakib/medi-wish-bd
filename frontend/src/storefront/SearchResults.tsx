'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { normalizeQuery, searchMaxPages, searchPageSize, type SearchPrice, type SearchSort } from '../lib/productSearch';
import type { PublicCategory } from '../lib/storefront';
import { EmptyState } from './EmptyState';
import { ProductCard } from './ProductCard';
import { useSearchState, writeSearch, type SearchState } from './searchState';
import { useProductSearch } from './useProductSearch';

const priceOptions: [SearchPrice, string][] = [
  ['ANY', 'priceAny'], ['UNDER_100', 'priceUnder100'], ['FROM_100_TO_500', 'price100To500'], ['OVER_500', 'priceOver500'],
];
const sortOptions: [SearchSort, string][] = [
  ['BEST_MATCH', 'sortBestMatch'], ['PRICE_ASC', 'sortPriceAsc'], ['PRICE_DESC', 'sortPriceDesc'],
];
const stateKey = ({ q, categoryId, price, sort, page }: SearchState) =>
  JSON.stringify([normalizeQuery(q), categoryId, price, sort, page]);

/**
 * The `/search` page body: results for the shared search state, updated live as the text, a filter, the sort or the
 * page changes. The count and the empty state show only for a settled answer; while loading the earlier cards stay.
 * Nothing here reads or writes the URL.
 */
export function SearchResults({ categories }: { categories: PublicCategory[] }) {
  const t = useTranslations('search');
  const state = useSearchState();
  const { status, data, retry } = useProductSearch(state);
  const results = useRef<HTMLElement>(null);
  // The exact search a page turn asked for; focus moves to the results only when that search's page arrives.
  const pageTurnTarget = useRef<string | null>(null);
  const query = normalizeQuery(state.q);
  const currentKey = stateKey(state);
  const ready = status === 'ready' && data !== null;
  // A restored page past the last result (the matches shrank): go back to the first page instead of showing it empty.
  const pastEnd = ready && data.items.length === 0 && data.totalItems > 0 && state.page > 0;

  useEffect(() => {
    if (pastEnd) writeSearch({ page: 0 });
  }, [pastEnd]);

  useEffect(() => {
    const target = pageTurnTarget.current;
    if (target === null) return;
    if (target !== currentKey || status === 'error') {
      pageTurnTarget.current = null;
    } else if (status === 'ready') {
      pageTurnTarget.current = null;
      results.current?.focus();
    }
  }, [status, currentKey]);

  function turnTo(page: number) {
    pageTurnTarget.current = stateKey({ ...state, page });
    writeSearch({ page });
  }

  if (status === 'short') {
    return (
      <main className="container page">
        <h1>{t('title')}</h1>
        <p className="muted">{t('prompt')}</p>
      </main>
    );
  }

  const totalPages = data ? Math.min(Math.ceil(data.totalItems / searchPageSize), searchMaxPages) : 0;
  return (
    <main className="container page">
      <h1 className="mb-0">{t('resultsFor', { query })}</h1>
      {ready && !pastEnd && <p className="muted">{t('resultCount', { count: data.totalItems })}</p>}
      <div className="search-filters">
        <div className="field">
          <label htmlFor="search-category">{t('category')}</label>
          <select id="search-category" className="select" value={state.categoryId ?? ''}
            onChange={(event) => writeSearch({ categoryId: event.target.value || null })}>
            <option value="">{t('allCategories')}</option>
            {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="search-price">{t('price')}</label>
          <select id="search-price" className="select" value={state.price}
            onChange={(event) => writeSearch({ price: event.target.value as SearchPrice })}>
            {priceOptions.map(([value, key]) => <option key={value} value={value}>{t(key)}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="search-sort">{t('sort')}</label>
          <select id="search-sort" className="select" value={state.sort}
            onChange={(event) => writeSearch({ sort: event.target.value as SearchSort })}>
            {sortOptions.map(([value, key]) => <option key={value} value={value}>{t(key)}</option>)}
          </select>
        </div>
      </div>
      <p role="status" aria-live="polite" className="small muted">{status === 'loading' ? t('searching') : ''}</p>
      <section id="search-results" aria-label={t('results')} tabIndex={-1} ref={results} aria-busy={status === 'loading'}>
        {status === 'error' ? (
          <div role="alert" className="alert alert-danger search-error">
            {t('errorText')} <button type="button" className="btn btn-secondary" onClick={retry}>{t('tryAgain')}</button>
          </div>
        ) : data && data.items.length > 0 && !pastEnd ? (
          <div className="product-grid">
            {data.items.map((product) => <ProductCard key={product.id} product={product} />)}
          </div>
        ) : ready && !pastEnd ? (
          <EmptyState title={t('noResultsTitle', { query })} text={t('noResultsText')} href="/categories"
            linkText={t('browseCategories')} />
        ) : null}
      </section>
      {status !== 'error' && data && !pastEnd && totalPages > 1 && (
        <nav className="store-pager" aria-label={t('pagination')}>
          <button type="button" className="btn btn-secondary" disabled={state.page === 0}
            onClick={() => turnTo(state.page - 1)}>{t('previous')}</button>
          <span>{t('pageOf', { page: state.page + 1, total: totalPages })}</span>
          <button type="button" className="btn btn-secondary" disabled={state.page >= totalPages - 1}
            onClick={() => turnTo(state.page + 1)}>{t('next')}</button>
        </nav>
      )}
    </main>
  );
}
