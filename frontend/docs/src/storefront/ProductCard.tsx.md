# `src/storefront/ProductCard.tsx`

Source: [`src/storefront/ProductCard.tsx`](../../../src/storefront/ProductCard.tsx)

Public Product card linking image and name to the Product details route. It renders the safe optional image or labelled placeholder, one discount badge, optional generic name, Sale Unit and price, then (Ticket 23) the client [`AddToCartButton`](../cart/AddToCartButton.tsx.md) with serializable props only: the id, name, Sale Unit and shown (possibly discounted) price. It has no stock claims or staff fields.

The image link is hidden from assistive technology and skipped by Tab (`aria-hidden`, `tabIndex={-1}`). The name link is the single link stop for a card, so each Product has one accessible link with its name; the Add button (or the stepper) follows it in Tab order. Mouse users can still click the image.

Verification: [`StorefrontComponents.test.tsx`](../../tests/StorefrontComponents.test.tsx.md) covers the ID-bound destination, labels, price, image fallback and that the one control is the Add button. The browser specs in [`storefrontA11y.spec.ts`](../../tests/browser/storefrontA11y.spec.ts.md) check the Tab order and link names on real cards.

## Ticket 49 rank

`ProductCard({ product, rank? })` takes an optional `rank`. With it the card shows a `.rank` badge, `<span className="rank"><span className="sr-only">Rank </span>#n</span>` (`storefront.rankLabel`), so a screen reader hears "Rank #n"; without it the card is unchanged. [`HomeMostSold`](HomeMostSold.tsx.md) is the only caller that passes it. Covered by [`StorefrontComponents.test.tsx`](../../tests/StorefrontComponents.test.tsx.md) (E2E-49-04).

**Ticket 65.** Money and dates are formatted for the active language (`useLocale()` passed to `formatTaka`/`formatDateTime`/`formatDate`), so Bangla shows Bengali digits and month names; English output is unchanged. Displayed numbers also go through `useFormatter().number(…, { useGrouping: false })`, so Bangla shows Bengali digits; English output is unchanged.
