# `tests/localeCallSites.test.ts`

Source: [`tests/localeCallSites.test.ts`](../../tests/localeCallSites.test.ts)

Two TypeScript-AST guards over `src/`; each file they need is parsed once.

- **Locale at every call (Ticket 65 U-F15):** every call to `formatTaka`/`formatSignedTaka` (third argument) and `formatDateTime`/`formatDate`/`formatMonth` (second argument) passes a locale. A fixture proves the guard flags each of the five without one.
- **No text written into a component (Ticket 69 G69-48):** no `.tsx` file has a letter in JSX text, in a string or template literal that a JSX expression can render (either side of `? :`, `&&`, `||`, `??` or `+`), or in an `aria-label`, `placeholder`, `title` or `alt`. Such text would stay the same in both languages. A fixture proves each form is found and that catalog calls, symbols, other attributes and a compared value pass. Text returned by a helper or held in a variable is not followed.
