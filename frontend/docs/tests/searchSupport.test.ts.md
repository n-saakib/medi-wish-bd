# Search browser-helper unit tests

Source: [`../../tests/searchSupport.test.ts`](../../tests/searchSupport.test.ts)

`tests/searchSupport.test.ts` validates the Ticket 19 browser helpers without a running application or PostgreSQL; `execFileSync` is mocked.

- `word()` yields distinct 10-letter words from the allowed letters; `typo()` changes exactly one letter and never returns its input, also when the fifth letter is already `x`.
- The result count is singular and plural, `copyText` accepts either apostrophe, the heading is quoted, and `suggestionPattern` matches the name followed by generic · Sale Unit (or the Sale Unit alone) and rejects a longer name.
- `expectSearchPage` accepts a valid page and rejects a wrong size, an extra key, duplicate ids, 25 items, a wrong page number and a `401`. `expectSearchRejected` accepts the exact envelope and rejects an extra key, an echoed secret in the body or a header, a foreign request id and a `401`.
- The filler-catalog SQL refuses a bad mark, an upper-case, malformed or injected category id, and a missing run schema before any `psql` call; valid SQL names the run schema, never `public.`, uses the mark only inside the three `md5` calls, and `seedSearchCatalog` returns the counted rows.

8 tests; passed on 2026-12-01 with `npx vitest run tests/searchSupport.test.ts`.
