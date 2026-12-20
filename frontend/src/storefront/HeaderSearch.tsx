'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '../i18n/locale';
import { useState, type FormEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { formatTaka } from '../lib/catalog';
import { suggestionCount } from '../lib/productSearch';
import { Icon } from '../shell/Icon';
import { useSearchState, writeSearch } from './searchState';
import { useProductSearch } from './useProductSearch';

const listId = 'header-search-list';
const optionId = (index: number) => `header-search-option-${index}`;

/**
 * The store header's search box: a combobox with up to five live suggestions and a last "See all results" row. The text
 * lives in the shared search store; navigation goes to `/products/{id}` or exactly `/search`, never with the text.
 * It searches only while the input has focus, and not at all on `/search`, whose page shows the results.
 */
export function HeaderSearch() {
  const t = useTranslations('search');
  const locale = useLocale() as Locale;
  const tStore = useTranslations('storefront');
  const router = useRouter();
  const onSearchPage = usePathname() === '/search';
  const state = useSearchState();
  const [focused, setFocused] = useState(false);
  const { status, data } = useProductSearch(
    onSearchPage || !focused ? null : { q: state.q, categoryId: null, price: 'ANY', sort: 'BEST_MATCH', page: 0 });
  const [closed, setClosed] = useState(false);
  const [active, setActive] = useState(-1);

  const items = data?.items.slice(0, suggestionCount) ?? [];
  const rowCount = items.length + 1;
  const open = focused && !closed && !onSearchPage && status === 'ready';
  const activeRow = open && active < rowCount ? active : -1;

  function close() {
    setClosed(true);
    setActive(-1);
  }

  function choose(row: number) {
    close();
    if (row >= 0 && row < items.length) router.push(`/products/${items[row].id}`);
    // Already on /search, which shows the live results: no duplicate history entry.
    else if (!onSearchPage) router.push('/search');
  }

  function chooseWithMouse(event: MouseEvent, row: number) {
    if (event.button !== 0) return;
    // Keeps focus in the input.
    event.preventDefault();
    choose(row);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    choose(-1);
  }

  function keyDown(event: KeyboardEvent<HTMLInputElement>) {
    // Keys during IME composition belong to the input method.
    if (event.nativeEvent.isComposing) return;
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        if (!open) setClosed(false);
        else setActive((activeRow + 1) % rowCount);
        break;
      case 'ArrowUp':
        if (!open) break;
        event.preventDefault();
        setActive(activeRow <= 0 ? rowCount - 1 : activeRow - 1);
        break;
      case 'Enter':
        event.preventDefault();
        choose(activeRow);
        break;
      case 'Escape':
        // Also stops the browser from clearing a search input.
        event.preventDefault();
        close();
        break;
    }
  }

  return (
    <form className="header-search" role="search" onSubmit={submit}>
      <label className="sr-only" htmlFor="header-search-input">{t('label')}</label>
      <input id="header-search-input" className="input" type="search" autoComplete="off" maxLength={100}
        placeholder={t('placeholder')} value={state.q} role="combobox" aria-autocomplete="list"
        aria-expanded={open} aria-controls={listId}
        aria-activedescendant={activeRow >= 0 ? optionId(activeRow) : undefined}
        onChange={(event) => {
          writeSearch({ q: event.target.value });
          setClosed(false);
          setActive(-1);
        }}
        onKeyDown={keyDown}
        onFocus={() => {
          setFocused(true);
          setClosed(false);
        }}
        onBlur={() => {
          setFocused(false);
          setActive(-1);
        }} />
      <button className="btn btn-primary header-search-submit" type="submit" aria-label={t('submit')}><Icon name="search" /></button>
      {open && (
        <div className="suggest" id={listId} role="listbox" aria-label={t('suggestions')}>
          {items.map((item, index) => (
            <div key={item.id} role="option" id={optionId(index)} aria-selected={index === activeRow} className="suggest-option"
              onMouseDown={(event) => chooseWithMouse(event, index)}>
              <span className="suggest-text">
                <span>{item.name}</span>
                <span className="suggest-meta">{item.genericName ? `${item.genericName} · ${item.saleUnit}` : item.saleUnit}</span>
              </span>
              <span className="price">{formatTaka(item.price.price, tStore('currency'), locale)}</span>
            </div>
          ))}
          <div role="option" id={optionId(items.length)} aria-selected={items.length === activeRow}
            className="suggest-option suggest-all"
            onMouseDown={(event) => chooseWithMouse(event, -1)}>
            {t('seeAll')}
          </div>
        </div>
      )}
      {/* A polite live region without role="status": the page's own status stays the only one on every page. */}
      <span className="sr-only" aria-live="polite" aria-atomic="true">{status === 'loading' ? t('searching') : ''}</span>
    </form>
  );
}
