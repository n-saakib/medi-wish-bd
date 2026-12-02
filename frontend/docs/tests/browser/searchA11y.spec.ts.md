# `tests/browser/searchA11y.spec.ts`

Source: [`../../../tests/browser/searchA11y.spec.ts`](../../../tests/browser/searchA11y.spec.ts)

Ticket 19 T7 accessibility and layout tests. One `beforeAll` seeds 25 Products sharing one word (two result pages).

- **E2E-19-24** one search landmark; the combobox has `aria-autocomplete="list"`, `aria-expanded` and `aria-controls` naming the listbox; options have ids; the three filters are labelled `select` elements; one status region; one `h1` in the results, empty, error and prompt states; images have alt text. Every control shows the focus ring when reached by Tab, and the sort works by arrow keys alone. Every target in the form, results, empty and error states and every suggestion row is at least 44 px tall.
- **E2E-19-25** at 375×812 and 1280×800: no horizontal page scroll on `/`, `/categories`, the prompt, results and open suggestion list; the box is at least 200 px wide; selects and the list stay inside the viewport; the grid has exactly 2 columns narrow and at least 4 wide; the box wraps under the logo on narrow screens and shares its row on wide ones.

Tags: `@t19`, `@t19-T7`, `@t19-ui` (5 tests per project).

Written test-first on 2026-12-01 before the search route, header box and `/search` page existed; it is expected to fail until Ticket 19 is implemented. It has not been run against a browser yet; see the [Ticket 19 E2E report](../../ticket-19-e2e.md).
