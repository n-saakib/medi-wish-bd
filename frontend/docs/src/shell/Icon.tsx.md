# `src/shell/Icon.tsx`

Source: [`src/shell/Icon.tsx`](../../../src/shell/Icon.tsx)

## Purpose

Inline SVG icons taken from `agent-docs/ui-design/assets/layout.js`. Only the icons the current pages use are kept: `plus` (logo mark), `user` (header account link), `chevronLeft` (auth header back link), `logout` (staff header sign-out button), and `alert` and `check` (alert tones).

## Exports

- `Icon({ name, className = 'icon' })` renders a 24×24-viewBox stroke icon that inherits `currentColor`. Icons are decorative: the SVG has `aria-hidden="true"` and `focusable="false"`, so the adjacent text always carries the meaning.
- `IconName` is the union of available icon names, so an unknown name fails type checking.

## Use cases and boundaries

Inlining avoids an icon font or extra requests. Add an icon here only when a page first needs it, rather than copying the full design set.

## Verification

Checked by `npm run typecheck` and exercised indirectly by the header and form tests; on 2026-09-26 both passed, and again on 2026-09-27 with `logout`, which the staff header test exercises.

Ticket 15 adds the design's image glyph for upload controls and labelled failure placeholders.

Ticket 09 adds only the design `x` path for the recovery dialog Close button. The surrounding labelled icon button supplies its accessible name; the SVG remains decorative.

Ticket 17 adds only the grid tile and verified-medicine review icons used by category and Product details views; the SVGs remain decorative and inherit the surrounding text color.

Ticket 19 adds the design `search` path (circle and handle, as in `layout.js`) for the header search button, which supplies the accessible name "Search".

Ticket 21 adds the design `upload` glyph (the Import file button) and `lock` glyph (the Moderator price notice).

Ticket 22 adds the design's `download` arrow for the Products page **Export** button and the export dialog's **Download export** button; both buttons carry their text name.

Ticket 23 adds the design's `cart` (header cart link), `minus` (stepper Decrease) and `trash` (Remove on `/cart`) paths; each control carries its own accessible name.

Ticket 30 adds the design's `truck` (header Track order link), `clock` (the lookup limit alert) and `info` (the info alert tone) paths.

## Ticket 40

Adds `phone` (the delivery card's call link) and `pin` (its address row), drawn from the design's `layout.js`.

Ticket 50 adds the design's `refresh` path (the Reports page **Refresh** button, which carries its own text).
