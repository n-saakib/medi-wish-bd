# `src/app/globals.css`

Source: [source](<../../../src/app/globals.css>).

## Purpose

This is the global stylesheet loaded once by the root layout. It holds the design tokens and component styles ported from `agent-docs/ui-design/assets/styles.css`, limited to what the delivered home, account, editable profile, sign-in, registration, staff landing, Users and roles and staff catalog pages use. There is no CSS framework or CSS-in-JS layer; components apply these class names directly. The Admin additions port card sections, responsive filters, locally scrollable tables, pager, labelled radio choice rows, history wrapping and text chips from the static designs.

Every control has a 44 px target (radios use the full label); keyboard focus has the amber outline. Narrow filters and private headings wrap instead of overflowing the document. No prototype JavaScript, sample data or unused future styles are imported. Layout/focus evidence belongs to browser suites and manual QA.

- **Tokens.** `:root` defines the brand greens, amber accent, ink/muted text, line, background and surface colors, tinted alert backgrounds, radii, a light shadow, the `--font` stack and the `1240px` content width, and sets `color-scheme: light`. `--brand-100` is the light brand border used by the brand chip and `--accent-50` is a light amber tint. The font stack names Inter and Hind Siliguri first but no webfont is downloaded; browsers fall back to installed or system fonts.
- **Base.** Border-box sizing, text-size-adjust, body font/color/background, link color, heading sizes, paragraph spacing and the helpers `.small`, `.muted`, `.center`, `.mt-8`, `.mt-16`, `.mt-24`, `.mb-0` and `.mono` (monospace stack). `:focus-visible` draws a 3 px amber outline on every focusable element.
- **Layout.** `.container` centers content with 16 px gutters, `.page` adds vertical page padding, `.stack` spaces children, `.card`/`.card-pad` form the account surface, and `.dl` lays out label/value pairs with wrapping values.
- **Buttons and icons.** `.btn` with `-primary`, `-secondary`, `-ghost` and `-block` variants; every button is at least 44 × 44 px. Disabled buttons are dimmed with a not-allowed cursor. `.btn-sm` uses smaller text and horizontal padding while retaining the 44 px minimum target for saved-address Edit controls. `.icon` (20 px) and `.icon-s` (16 px) size inline SVGs. `.icon-btn` is a 44 × 44 px icon-only button (the staff header's sign-out). `.chip`/`.chip-brand` form the `Super Admin` label, which always carries text.
- **Forms.** `.field`, `.hint` and `.input` give labelled 44 px inputs; focused inputs get the amber outline.
- **Alerts.** `.alert` plus `-success`, `-warn` and `-danger` tones. The [`Alert`](../shell/Alert.tsx.md) component always pairs a tone with an icon and text, so status is not conveyed by color alone.
- **Store header.** `.site-header` is sticky; `.logo`, `.logo-mark`, `.header-actions` and `.header-link` style the logo and account link, with the username truncated at 24 characters. At 860 px and below the link label is visually hidden with the `sr-only` technique rather than `display: none`, so the icon-only link keeps its accessible name.
- **Home hero.** `.hero-main` is the green gradient panel for the home heading and preparation copy, with reduced padding at 860 px and below.
- **Auth pages.** `.auth-header` is the 72 px sign-in/register header; at 480 px and below its button padding shrinks and the "Back to home" label is visually hidden in the same accessible way. `.auth-wrap` centers the form card below the header and `.auth-card` caps it at 440 px; the account and staff pages reuse `.auth-card` for its width.
- **Account profile.** `.profile-card` caps the editor at 700 px, `.profile-label` styles read-only labels and `.profile-actions` rows wrap on narrow screens. `.profile-field-error` keeps field errors readable, and the native `.profile-dialog` (reused by the address and image dialogs) caps its width at 440 px with viewport gutters, a dimmed backdrop and the existing 44 px inputs/buttons and amber focus rings.
- **Staff header.** `.staff-top` is the white header, at least 64 px high, with the logo, language button and sign-out button. It wraps onto a second line instead of scrolling the page when they do not fit, as at 375 px with 200 % text (Ticket 55, after the Ticket 65 language button).
- **Staff catalog.** `.catalog-heading`, `.catalog-filters`, `.catalog-form-grid`, `.catalog-inline-form` and `.catalog-pager` lay out the list, editor and category forms. `.catalog-table-scroll` confines horizontal scrolling to its table card on mobile; `.catalog-check` makes checkbox/radio labels at least 44 px high. `.field-error` carries validation text, `.catalog-history` separates audit entries with a muted readable timestamp under each action, and `.sr-only` preserves accessible table column names. Status chips carry text, and all focused controls retain the amber ring.

At 600 px and below, `.admin-users` and `.guest-orders` toolbar fields take the full width so the filter inputs stack (Ticket 44 reuses the Admin Users pattern).

Footer and order styles from the design system are not included because those features are not implemented.

Catalog field grids use a zero minimum track so a native select with an accepted 80-character category option can shrink inside its filter/editor/inline form. Table header cells position their visually hidden column labels locally; otherwise an absolute label in the last column can escape the scrolling container and expand the page. These rules preserve internal table scrolling on 375 px pages; no page-level overflow is hidden.

## Use and verification

[`src/app/layout.tsx`](layout.tsx.md) imports this file once. On 2026-09-26 `npm run lint` and `npm run build` passed with this stylesheet, and again on 2026-09-27. Responsive and focus appearance is a browser concern; its verification is recorded in the Ticket 03.01 evidence.
The table wrapper is positioned so its absolutely positioned screen-reader-only column heading remains contained by the local horizontal scrollport. The 375 px manual review exposed a document width of 535 px before this fix; the mobile browser check protects document overflow.

Catalog chips now port the exact design information, success and warning text/background/border tokens. The base chip supplies neutral background, muted text and line border; chip-brand remains the existing brand variant. Only variants used by delivered pages are included.

Product MRP and price headers/cells use .num for right alignment and tabular numerals, matching the staff-products design.

Tickets 08 and 14 each added `.sr-only`, `.chip-success` and `.chip-warn`; the merge keeps one shared rule per selector with the design's token values, next to the other chip variants.

Closing-pass fix (2026-10-08): `.catalog-form-grid` aligns its fields to the top, so a field error under one input no longer pushes the neighbouring inputs out of line. A field error after a `.catalog-check` label (the Product's Active error) is a block under the label instead of running into its text.

Ticket 15 ports the image grid, thumbnail and dashed upload slot from the staff-product-edit design. The grid has two columns up to 700px and four on wider screens; the main thumbnail has a brand border. Dialog previews fit the viewport, actions wrap and image controls retain 44px targets. Labelled placeholders occupy the thumbnail. The image-upload-slot override makes the shared empty-slot square without changing its base design.

The remove-confirmation button uses the design danger token and filled button style, retaining its explicit Remove label.

## Ticket 16

Ticket 16 reuses catalog controls and adds pill status tabs with 44 px minimum controls, count spans, selected state, and a modal discount dialog. The dialog bounds width and dynamic-viewport height and scrolls vertically for shorter/mobile viewports.

Ticket 22 changes one selector: `.discount-dialog fieldset, .profile-dialog fieldset` removes the browser's default fieldset border, padding and margin in the export dialog too. The export dialog otherwise reuses `.profile-dialog`, `.choice`, `.grid-2`, `.hint`, `.row` and the button styles.

Ticket 12 ports the three-column responsive address grid, outlined default card and dashed Add tile from the design. Adds danger-ghost Remove, spacing, 44px small buttons, and anywhere wrapping for accepted maximum-length text. The existing native profile dialog, checkbox and alert styles are reused.

The integrated stylesheet keeps one unchanged shared empty-slot rule and its hover rule. Address grid breakpoints at 960px and 640px and the image grid breakpoint at 700px remain independent; image-upload-slot alone supplies the square override.

`.profile-actions-start` pushes the first dialog action to the start of a `.profile-actions` row.

`.link-btn` is a text-styled button: inherited font, brand text, no border/background, hover underline and 44 px minimum height, with the global amber focus ring. `.input.mono` keeps a monospaced input despite the shared input font shorthand; it reuses the `.mono` font declaration.

Ticket 17 adds the category bar (its current link has the `is-active` brand color and a 2 px inset underline), responsive category tiles and five-column Product grid, price hierarchy and badges, 44 px navigation/card/pager/gallery targets, the two-column Product details layout, visible description line breaks, gallery thumbnails and generic empty/not-found/error views. At narrow widths the product grid becomes two columns, details stack at 700 px and below, and only the category bar scrolls horizontally. Existing amber focus-visible styling remains shared; because the bar's horizontal scroll box clips anything outside it, `.catnav-links a:focus-visible` draws the ring inside the link (`outline-offset: -3px`) without changing the bar's height. The 44 px flex breadcrumb is scoped to `.storefront-breadcrumb`, so staff `.breadcrumb` navs (Product editor, user role form) keep only the shared bottom margin. The card Sale Unit uses `--muted` (about 5.4:1 on white; relative luminance of `#5a6e67` ≈ 0.143), as plan §4.0.5 maps the design's `--faint`; no `--faint` token is added because it fails WCAG AA for small text.

Ticket 19 adds the header search block: `.header-search` (flexible, at most 560 px, shares the logo row on wide screens; at 860 px and narrower the header bar wraps and the box takes a full row under the logo), the 44 px `.header-search-submit`, the absolutely positioned `.suggest` list with 44 px `.suggest-option` rows (active and hover rows use `--brand-50`), `.suggest-text`/`.suggest-meta` for the name and generic name · Sale Unit lines, the bordered `.suggest-all` row, the wrapping `.search-filters` row (full-width selects at 600 px and narrower) and `.search-error` alignment for the results alert. The list shadow is a literal because the existing `--shadow` token is a 1 px card shadow. Focus rings reuse the shared amber styles.

Ticket 21 ports the design's `.page-head` (heading row with a muted lead) and `.kpi` count tiles (`.label`, `.value`, and `.kpi.is-alert` in the warn tone) for the Import page; nothing else of the design system is added.

Ticket 23 adds the guest cart styles from `cart.html` and `product.html`: `.strong`, `.header-link { position: relative }`, `.cart-icon` and the header `.count-dot` (anchored to the icon's top-right corner, ending 4 px past it inside the link's gap, so it never covers the "Cart" text); `.stepper` (46 px tall so its buttons inside the 1 px border are 44 × 44 px, inner focus ring; `.stepper-lg` 136 × 48 on the Product page); `.card-cart`, `.cart-note`, `.cart-form`, `.add-to-cart`, `.cart-message`, `.cart-error` and `.cart-notices` (no bottom margin while empty, since it is always rendered as the notices' live region); `.split` and `.sticky` (the summary beside the lines, below them at 960 px and narrower); `.line-item`, `.line-thumb`, `.line-name` (44 px tall) and `.totals`, with the line controls under the name at 600 px. The header's "Cart" text uses `.cart-link-text`, not `.label-text`, so the 860 px rule never clips it; at 480 px the cart link narrows its padding.

Ticket 25 adds the checkout and Order placed styles from `checkout.html` and `order-confirmation.html`: `.error-text` (field errors), `.form-grid` (two columns, `.full` spanning both; one column at 600 px), `.totals .grand` (the bold Total row above a rule), `.narrow-s`, `.secret` and `.secret-title` (the amber panel), `.secret .secret-value` (wraps with the Copy button; the `code` breaks anywhere and is smaller at 480 px), `.checkout-head` (the sign-in link at least 44 px high), `.checkout-alerts`, `.card-title`, `.choice-text` and `.placed-actions`.

Ticket 07 ports `.secret-value` (the issued recovery code in a monospaced amber-bordered block) and the design's `.timeline` (dot and line per row, `.is-muted` grey dot for a not-verified check; times use `--muted`, not the missing `--faint`), gives `.recovery-history summary` a 44 px target, and adds `.field-link` (an inline-flex link at least 44 px high) for the `Forgot?` link.

Ticket 33 ports `.narrow` (720 px, the Order details column) from the design, widens the right-aligned tabular `.num` rule from `.catalog-table` to `.table` (the history total), and adds `.orders-link` (inline-flex, at least 44 px high, no wrapping: the history row link, the details back link and the not-found link), `.order-more > summary` (a 44 px disclosure target like `.recovery-history summary`, keeping the disclosure triangle) and `.line-item.no-thumb` (two columns, name and line total; the total stays right-aligned at 600 px). `.table .table-head-hidden th` drops header padding and border, so a header row whose labels are `.sr-only` takes no visible space while staying a table header group.

Ticket 30 ports the design's `.alert-info` tone (the in-place "Enter your Tracking Number and password again." notice); the tracking pages otherwise reuse existing styles.

Ticket 32 ports the design's `.check` row (checkbox beside its label and help; an 18 px box with the brand accent and a pointer on the label) for the Store settings card and adds `.store-settings-foot` (Save right-aligned in the card foot). The checkout email field and the Order placed send reuse existing styles.

Ticket 37 adds `.btn-danger-outline` (Reject order on the card; its hover darkens the border and tints the background, as `.btn-secondary:hover`), `.chip-danger` (Cancelled and Rejected chips) and `.review-reason` (`white-space: pre-wrap`, `overflow-wrap: anywhere`) for the reason textarea and the History reason.

## Ticket 40

Delivery page rules from the design's `styles.css`: `.delivery-top` (sticky brand header, 640 px container with a 12 px gap and a non-wrapping row whose `.username` truncates with an ellipsis, white logo and sign-out icon), `.delivery-wrap` (640 px column), `.delivery-card` (head row, address row with `pin`, 44 px call link, larger cash amount) and `.panel-tint` (the cash panel).

## Ticket 41

`.progress` (a five-column grid; the `ol` also resets its list style), `.progress-step` (label, connector line and dot) with `.is-done` and `.is-current`, ported from `order-detail.html` for the customer tracker. `.sr-only` and `.chip-danger` already existed. `.timeline time` also gets `white-space: pre-wrap` and `overflow-wrap: anywhere`, so a long unbroken failed-attempt note in the staff History line wraps and its line feeds are kept.

## Ticket 52

`.message-list` (the Customer messages rows: no bullets, 12 px between rows, the follow-up line under its row) and `.follow-up-alert .alert-body` (spacing between the alert sentence, its **Mark followed up** button and a save error).

## Ticket 38

`.choice-hint` makes the hint line of a radio option a block inside its `.choice-text` label (Store settings cutoff options).


## Ticket 39

`.tabs` (Current and Original tab strip in a card header, 44 px targets, the brand underline on `.is-active`; the strip scrolls and clips, so a tab's focus ring is drawn inside it with `outline-offset: -3px`), `.revise-quantity` (the dialog's quantity inputs) and `.line-item.is-removed` (a removed line's `.name` is struck through and its `.name` and `.right` amount are dimmed; the removed marker text stays at full contrast).

## Ticket 43

`.request-card > div { flex: 1; min-width: 0; }` lets the Cancellation request card's text wrap inside the alert's flex row.

## Ticket 46

`.closure-points` gives the closure page's bullet list its 18 px left padding (the design's inline style). `.closure-open-link` makes the closing warning's **View them** link an inline-flex, at least 44 px high target (as `.cart-prompt a`).
## Ticket 50

`.grid-5` (five total tiles; three columns at 1200 px, two at 700 px), `.kpi .delta`, `.freshness` with its dot and `.is-stale`, ported from the design. The shared `.kpi .value` rule also has `overflow-wrap: anywhere` so a long amount wraps inside its tile, and at 480 px the five tiles have narrower padding and smaller figures so that an ordinary negative amount fits on one line. `.report-range` (added to the Custom form's `.catalog-filters` row, which keeps Show bottom-aligned) makes From and To compact as in the design; at 640 px and below each takes a full row, so they are equally wide and Show wraps below. Catalog filters are unchanged.

## Ticket 48

`.staff-home-links` joins the shared flex rule of `.catalog-heading, .catalog-pager, .catalog-home-links` and then start-aligns (`justify-content: flex-start`), so the staff home links keep their gap and wrapping without being spread across the row; `.catalog-home-links` is unchanged. `a.kpi` (a linked dashboard tile: inherited colour, no underline, brand border on hover, inset amber `:focus-visible` ring), `.dashboard-load` (the Delivery load `details`: 44 px `summary`, a rule under it when open), `.dashboard-note` (padding for a note or empty sentence inside a card) and `.table tbody th[scope="row"]` (a row header reads as a cell, not as an uppercase column heading). `.grid-5`, `.kpi`, `.kpi.is-alert` and `.freshness` already existed.

## Ticket 49

`.product-card .rank` (the Most Sold rank badge: top-right of the card, dark brand background, white bold small text) is ported from the design's `styles.css`, mirroring `.badge-sale` on the left. The Reports card reuses `.card`, `.card-head`, `.table-wrap`, `.table` (with its `.num` column), `.cart-error`, `.small` and `.muted`; the homepage section reuses `.section-title` and `.product-grid`.

## Ticket 65

`:root:lang(bn)` appends the Bengali-capable system fonts (Noto Sans Bengali, Nirmala UI, Shonar Bangla, Vrinda, Kalpurush, Siyam Rupali, Bangla Sangam MN) after the unchanged Latin stack, so English pages and Latin text on a Bangla page are unchanged; no web font is downloaded. `:root:lang(bn) body` has line height 1.6, `:lang(bn)` headings 1.4 and chips 1.6, so conjuncts and vowel signs are not clipped. `.delivery-top .btn-ghost` is white so the language switch reads on the brand header. The switch never shrinks there (`flex-shrink: 0`, with 12 px side padding at 480 px and below), so a long username is the only thing that gives way; before 2026-12-22 a long name squeezed the button until its text left its padding, and in a wide system font its box.

## Ticket 76

`.btn[aria-disabled="true"]` joins the closing-account rule for focusable controls that look disabled; the busy **Retry** of the Most Sold card uses it, and `.btn[aria-busy="true"]` still gives it the progress cursor.
