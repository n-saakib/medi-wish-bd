# `messages/en.json`

Source: [source](<../../messages/en.json>).

## Purpose

The English catalog supplies all user-visible text through `next-intl`. Server routes use `getTranslations`; client components use `useTranslations`. Message values contain presentation copy rather than credentials or backend diagnostics.

## Namespaces

- `metadata`, `header` and `home`: document titles, shell navigation, the storefront hero and sign-out notices.
- `signIn` and `register`: authentication fields, notices and submit states. Registration states the 6–30 character password hint and one message per refused field: `usernameInvalid`, `mobileInvalid`, `emailInvalid` and `passwordInvalid`; a server `INVALID_REQUEST` uses `errors.checkDetails`.
- `account`: current account labels, session loading, sign-out and **Edit profile** navigation.
- `profile`: profile title, loading, field labels (Username, Full name, Mobile, Email, Date of birth) with the `(optional)` marker, the Current password label, save, saved and reload copy and the client field errors `fullNameInvalid`, `mobileInvalid` (“Enter an 11-digit mobile number.”), `emailInvalid` and `dateOfBirthInvalid`.
- `staffHome`: staff page title, access check, staff identity (username, role names, Super Admin) and the Users and roles, Discounts, Products and Categories link names.
- `adminUsers`: Users and roles list/detail filters, rows, role labels and reasons, save/history and bounded failure copy (Ticket 08).
- `catalog` — Product list filters, row labels, editor fields, pricing, audit history, validation, stale/empty/loading/saved states and the BDT currency symbol used by `formatTaka`. Unset money uses “Not set”; filter text is “Any status”/“Needs price (not purchasable),” while chips stay concise. History distinguishes details edits and each review-flag direction.
- `categories` — category list, inline editor, paging and validation states.
- `errors`: bounded error-code copy, including `staleUpdate` (“This record changed after you opened it. Reload and try again.”), `accountClosing` (“Your account is closing.”) and `checkDetails` (“Check your details and try again.”), `priceRequired`, `categoryNameTaken`, `roleChangeRefused`, `accessDenied` and `notFound`, `currentPasswordInvalid` (“Enter your current password to change your email or mobile.”), plus established authentication, duplicate-user, rate-limit (`tooManyAttempts`), invalid-response and generic messages.

Only English is configured.

**Ticket 24 `cart` strings.** `signInToSave` (rich text with a `<link>`), `loadFailed`, `updateFailed`, `mergeFailed`, `mergeCapped`, `mergeFull`, `mergeUnavailable`, `closing` and `unknownProduct`.

**Ticket 25 strings.** `cart` adds `delivery`, `deliveryFailed`, `total` and `checkout` for the `/cart` summary. The new `checkout` namespace holds the page title, the guest sign-in prompt (rich text with a `<link>`), the Delivery and Payment section names, New address, Cash on Delivery, the Summary rows (`itemsCount` plural, `deliveryFee`, `total`, `youSave`), `placeOrder`/`placing` ("Placing order…"), `loadFailed`, `emptyUnavailable` (rich text linking to the cart), `closing`, `changed` (with the new total), `failed`, `retry`, and the Order placed view (`placed`, `payOnDelivery`, `saveTheseTitle`, `shownOnce`, `trackingNumber`, `password`, `copy` (visible text), `copyValue` ("Copy {label}", each Copy button's accessible name), `copied` ("{label} copied."), `alreadyPlaced`, `contactSupport`, `cartEmptied`, `continueShopping`, `viewCart`, `saveAddressPrompt`, `saveAddress`, `addressSaved`). No string interpolates a password or address.

**Ticket 32 strings.** `checkout` adds the guest field `email` ("Email (optional)") and `emailHint`, and the Order placed send states `emailAction` ("Email it to me"), `emailSent`, `emailFailed`, `emailUnknown` and `emailUnavailable` (no string interpolates the password or an address). `staffHome.storeSettings` names the Admin link. The new `storeSettings` namespace holds `pageTitle`, `title`, `loading`, `loadFailed`, `retry`, `accessDenied` ("Only Admins can change store settings."), the `guestPasswordEmail` card `title`, `label` and `help`, `save` and `saved`.

## Ticket 35

New `orders.paid` ("Paid (cash on delivery)") and `orders.refund.*` (the customer block: chip texts, "Your reason", "Our reason", the earlier rejection line, the dialog and its field errors); `staffOrders.tabs.REFUNDS`, `staffOrders.caption.REFUNDS`, `staffOrders.empty.REFUNDS` and `staffOrders.refund.*` (the section, the Decision dialog, hints including `rejectOnly` for a cap of 0, and notices); `collection.voidUnavailable`; and `customerMessages.events.REFUND_REQUESTED|APPROVED|REJECTED` ("Refund requested", "Refund approved", "Refund not approved"). The Refunds tab wording is: caption "Orders with a refund request to review, longest-waiting request first"; empty text "No refund requests are waiting for a decision."

## Verification

Mounted tests assert catalog labels and bounded alerts. The production build resolves metadata and component keys. Ticket 11 browser checks assert the accepted copy and profile accessibility.
Externalized English next-intl messages for the delivered home/account/authentication/staff pages. `adminUsers` supplies list/detail filters, rows, role labels/reasons, save/history and bounded failure copy. `staffHome.usersAndRoles` names the Admin link; shared errors add staleUpdate, roleChangeRefused, accessDenied and notFound. Server diagnostics and private field values are never interpolated into error messages.

Product and Category stale-edit banners keep their feature-specific guidance next to the shared stale-update message. Catalog empty-page messages distinguish a page with no returned rows from an entirely empty catalog.

Accessibility additions (2026-10-08): `staffHome.staffPages` names the staff link landmark; `catalog.editProduct` titles the Product edit page; `catalog.editNamed` and `categories.editNamed` (`Edit {name}`) give each row's Edit control a distinct accessible name.

UX additions (2026-10-08): `catalog.moneyRange` (“Enter an amount from 0.01 to 9,999,999.99.”), `catalog.priceSetMrpRemoved` (“Price set to {price} (MRP removed) by {username}”) and `catalog.breadcrumb` for the Product editor's link back to Products. The user chose this copy on 2026-10-08.

Closing-pass additions (2026-10-08): `register.usernameInvalid`, `register.mobileInvalid`, `register.emailInvalid` and `register.passwordInvalid` replace the removed `register.invalid`; `catalog.priceRequiredModerator` (“An Admin must add a price before this product can be active.”) tells a Moderator who must price a Product.

Ticket 15 uses a separate productImages namespace for card/dialog labels, fallback alt descriptions, progress, confirmations, retry and stale-state notices. Shared errors add imageInvalid, imageLimitReached and storageUnavailable; diagnostics and filenames do not enter UI error copy.

## Ticket 16

Ticket 16 externalizes the discounts namespace for tab counts, table/dialog labels, field validation, loading/empty/retry/stale/save/unknown-outcome states and End now confirmation. Catalog gains applied-discount chips and derived history copy; staffHome gains Discounts; errors gains the two discount conflict messages. Accepted design omits preview and loses-to hints and links to existing Categories rather than repeating that page.

Unknown-create guidance requires retrying the original command before another change. Retry pending discount reopens the retained frozen command after Cancel; a list refresh alone does not establish its outcome.

Ticket 12 adds addresses for page/dialog labels, full/empty/recovery/default-promotion copy and a changeNotice interpolating configured calendar limits and remaining allowance. account.addresses names the navigation link. errors.addressBookFull and errors.addressChangeLimit supply bounded refusal copy.

English text uses typographic apostrophes and ellipses consistently.

Ticket 17 adds request-time category navigation and server-rendered public Product details. The new storefront namespace externalizes category links, page counts, empty/not-found/error states, price/MRP labels, the conditional review note (product-neutral, because Equipment can also require validation; owner decision 2026-10-22, passed the Ticket 17 browser suites the same day), About fields, gallery controls and canonical descriptions. The home hero keeps its existing copy; the category bar and home grid hide on a failed shared read, while dedicated catalog routes show their generic error boundary. Ticket 18 adds `storefront.offers` ("Offers"), the heading of the homepage Offers section.

Ticket 22 adds the catalog export copy of implementation plan T3: `catalog.export`, `exportTitle`, `exportScope` (an ICU plural: “1 product matches” / “N products match” “the applied filters.”), `exportFormat`, `exportCsv`, `exportXlsx`, `exportHint`, `exportDownload`, `exportPreparing`, `exportDone` and `exportCancel`. Failures reuse the shared `errors` keys; no error key is added.

Ticket 13 adds `adminUsers.tabs` for the memory-only Roles/Profiles controls and `adminProfiles` for new search/card fields, loading, account states and retry/denial copy. Shared search, pager, role names, errors and not-found text reuse `adminUsers` and `staffHome.roleNames`.

Ticket 19 adds the `search` namespace: the header box label, placeholder, submit name, "Suggestions" and "See all results"; the results page title, `“{query}”` heading, plural result count, region name, prompt, "Searching…", empty state ("No results for “{query}”", hint, Browse categories), error text and Try again; the Category, Price range and Sort by labels with their options; and the pager copy. The text matches `agent-docs/ui-design/search.html` and the browser tests' `searchCopy` table; the empty-state hint has no hotline number.

Ticket 21 adds `catalog.import` (the Products page link), the `catalogImport` namespace (page copy, tiles, ICU-plural counted lines and Import button, the problems table and one reason per problem code under `catalogImport.problems`) and the four `errors.import*` messages, worded exactly as the API's `IMPORT_*` messages.

Ticket 22.01 changes `catalog.exportHint` to "Exports catalog fields and today's derived prices; no customer or order data.", because the export now carries the five `derived.*` columns. It adds `catalogImport.derivedNotice`, an ICU plural: "Derived price columns are for reference only. 1 row has / {count} rows have derived values that differ from today's prices; they were not imported." No error key is added.

Ticket 23 adds the `cart` namespace (plan §4.7: Add and Add to cart, the quantity and its message, stepper and Remove names, added, capped and full results, View cart, the empty state, loading, the quote failure and Try again, the price-change notice, the unavailable line, Items, You save, the unit price line and the header link and plural count) plus `summary` ("Summary", the summary aside's name), and renames `header.accountNav` to "Account and cart" because the navigation now holds the cart link. No string mentions stock, reservation or checkout.

Ticket 07 adds `signIn.forgot` (“Forgot?”), the `recoverAccess` namespace for `/recover-access` (title, intro, labels, placeholder, password hint, the `usernameRequired`, `codeFormat`, `passwordInvalid` and `passwordTooLong` field errors (the last when a longer new password is cleared), `codeInvalid`, busy, success and Sign in copy) and the `accountRecovery` namespace for the Admin card and check dialog (heading, hint, start, pending-code chip, `SELF`/`NOT_CUSTOMER` lines, history, deleted actor, code used, loading, load error and Retry, method and outcome names, dialog labels, the six `errors.*` and the issued, not-verified and replayed result copy).

Ticket 33 adds `account.orders` and `checkout.myOrders` ("My orders", the `/account` and account Order placed links) and the `orders` namespace (plan §7.5): title, loading, `loadingDetail` ("Loading your order…", the details page's status), empty state and Start shopping, the table caption and column names, Previous, Next and `pageStatus` ("Page {page} of {pages}"), `status.PLACED` ("Placed"), the generic `detailTitle` ("Order details"), the back link, `placedLine` ("{date} · {payment}") with `cashOnDelivery`, `lineMeta` ("{saleUnit} · {quantity} × {unitPrice}"), `productsLabel` ("Products", the details card's accessible name), `deliveryContact` ("{recipientName} · {mobile}") and `deliveryAddress` ("{addressLine}, {city}"), Delivery, Total, "Delivery and history", the Placed event, "Order not found", "We couldn't find this order." and Try again. No string mentions cancel, refund, payment status or a hotline.

Ticket 30 adds `header.trackOrder` ("Track order"), `orders.guestPrompt` ("Ordered as a guest? <link>Track it here</link>") and the `tracking` namespace (plan §7.5): the title, field labels and placeholder, the two field errors, Track and "Checking…", the mismatch, limit ("Too many tries. Wait 10 minutes and try again."), invalid and unavailable ("We couldn’t reach Medi Wish. Try again.") alerts, the access-ended notice, the support line, "Ordered while signed in? <link>My orders</link>", Track another order, loading and Try again. The copy matches the browser tests' `guestTrackingCopy`; nothing mentions OTP, password reset or contact lookup.

## Ticket 34

`orders.status.CONFIRMED` ("Confirmed") lets the Ticket 33 account views and the Ticket 30 tracked Order show a Confirmed Order. `staffHome.orders` names the first staff link. Ticket 44 adds `staffHome.guestOrders` and the `staffGuestOrders` namespace (title, intro, labels, placeholders, the two inline errors, Filter/Clear, the account-orders note, caption, column names, status labels, range, empty, Previous/Next, Try again). The `staffOrders` namespace carries the queue (title, tabs, sr-only captions, column names, status/review/type labels, `cod`, range and empty copy, Previous/Next, Try again) and the detail (generic `detailTitle`, meta line, Confirm order dialog title and body, line meta, totals, the Delivery details/Payment/History disclosures, history entries with the actor or `formerStaff`, and the `confirmed`, `stale`, `confirmWentThrough` and not-found copy). Values are interpolated only from the projected Order; no profile data.

Ticket 45 adds the `staffGuestPassword` namespace: section heading and text, **Regenerate password**, dialog title (interpolates the Tracking Number), method labels, note label and hint, outcome labels, Cancel and **Record verification**, the secret panel (heading, shown-once text, Copy, Copied), result heading, Done, and the not-verified, replayed, stale and uncertain notices and the three validation messages. No password or note is ever interpolated.

Ticket 37 adds `orders.status.CANCELLED` and `staffGuestOrders.status.CANCELLED` ("Cancelled"); in `staffOrders` the Review tab, caption and empty copy, `status.CANCELLED`, `review.APPROVED`/`REJECTED` and the `historyEntry` lines for Cancelled, Approved and Rejected; and the `manualReview` namespace: card heading and text, Approve and Reject order, both dialog titles and bodies, Keep reviewing and Keep order, the reason label, the `{count}/{max}` counter, the three reason errors, "Check the reason and try again.", "Order approved.", "Order rejected and cancelled." and "Your decision went through.". No reason is ever interpolated into a notice.

## Ticket 40

- `dispatch.*`: staff Mark ready and change dialogs, the Delivery person card, notices, the went-through alert, the changed History line and "a former user".
- `delivery.*`: the `/delivery` page (tabs, status chips, card text, products plural, cash label, pickup dialog, outcome messages, empty states, pager, Try again).
- `staffOrders`: the Ready tab, caption and empty text, and History lines for Ready and Out for delivery.
- `status.READY_FOR_DELIVERY` and `status.OUT_FOR_DELIVERY` in `orders`, `staffOrders` and `staffGuestOrders`; `account.myDeliveries`.

## Ticket 41 (customer part)

`orders.status.FAILED_DELIVERY` ("Delivery attempt failed"), `DELIVERED` ("Delivered") and `RETURNED` ("Returned"); `staffGuestOrders.status.FAILED_DELIVERY` ("Failed delivery"), `DELIVERED` and `RETURNED`; `orders.progress.*`: `label` ("Progress"), the five step labels (`placed`, `confirmed`, `ready`, `onTheWay`, `delivered`) and the hidden words `done` and `current`.

## Ticket 41 (staff and delivery part)

- `delivery.tabs` order is OUT_FOR_DELIVERY ("To deliver") then READY_FOR_DELIVERY ("Ready to pick up"); new keys `retryChip`, `previousAttempt`, `deliveredButton`, `failedButton`, `deliveredTitle`, `deliveredBody`, `confirmDelivered`, `failedTitle`, `delivered`, `failedRecorded`, `alreadyUpdated`; `empty.OUT_FOR_DELIVERY`.
- `staffOrders`: the Failed delivery tab, caption and empty text; `status.FAILED_DELIVERY`, `DELIVERED`, `RETURNED`; `historyEntry` lines for the same three.
- New top-level `outcome`: `arrangeRetry`, `recordReturn`, `recordFailed`, `retryTitle`, `retryBody`, `retrySubmit`, `returnTitle`, `returnBody`, `failedHint`, `retried`, `returned`, `failedRecorded`, `ineligibleOut`, `lastAttempt`, and `note` (`label`, `back`, `submit`, `invalid.required`, `invalid.tooLong`, `invalid.control`, `invalid.refused`).

## Ticket 52

- `staffOrders.tabs.MESSAGES` ("Failed messages"), `caption.MESSAGES` and `empty.MESSAGES`.
- `customerMessages.*`: the **Customer messages** section title, loading, load failure, Try again and empty text; event labels (seven known types, including Ticket 41's "Delivered", "Delivery failed" and "Returned", which match the staff History wording, and the generic "Customer message"), channel, status and reason labels, the ICU-plural "try"/"tries", the single and several-message alert sentences (`kind` selects "wasn’t delivered" or "may not have arrived"), "Mark followed up", "Couldn’t save. Try again.", "Followed up by {by}, {time}" and "a former staff member". "Sent" means accepted by the provider, not delivered; the screen does not say more.

## Ticket 42

`staffOrders.tabs.CASH_TO_RECORD`, `caption.CASH_TO_RECORD` and `empty.CASH_TO_RECORD`; `staffOrders.paymentState` is now `{NOT_COLLECTED: "COD · not collected", COLLECTED: "COD · collected"}`. New `collection` namespace: the record dialog (title, body, labels "Cash received (৳)", "Received at", "Bangladesh time", "Note (optional)" / "Note (required)", hints, errors, "Check the amount, time and note and try again."), the void dialog ("Void this collection?", "Reason", reason errors), the Payment rows and entry templates ("Order total", "Collected", "More than the order total", "Less than the order total", "Earlier records"), and the two success notices.
## Ticket 38

New keys: `orders.cancel` (`action`, `dialogTitle`, `dialogBody`, `keep`, `close`, `confirm`, `support`, `cancelled`, `changed`; `support` is the single owner-pending support line with no phone number or email); `staffOrders.cancelOrder` (`action`, `dialogTitle`, `dialogBody`, `reasonLabel`, `counter`, `keep`, `confirm`, `cancelled`, `wentThrough`, `invalidReason`, `reasonInvalid.required|tooLong|control`); `staffOrders.historyEntry.CANCELLED_BY_CUSTOMER` and `CANCELLED_NOTE`; `customerMessages.events.ORDER_CANCELLED`; `storeSettings.cutoff` (`title`, `current`, `help`, `option.*`, `optionHint.*`, `default`, `hint`, `save`, `saved`, `history`, `colWhen`, `colOld`, `colNew`, `colAdmin`, `noChanges`).

## Ticket 36

`orders.refunded` ("Refunded"), `orders.refund.refunded` ("Refunded · {amount}") and `orders.refund.sentOn` ("Sent on {date}"); `staffOrders.tabs`, `caption` and `empty` for `REFUNDS_TO_SEND`; `staffOrders.refund.state.COMPLETED`, `evidence`, `recorded`, the `record.*` dialog copy (including `record.noteHint` "Staff only.", `record.noteHintRequired` "Say why the rest closes. Staff only." and `record.dateOnly` "The date must be {date}." for a single allowed day; `record.dateUpTo` "Choose a date on or before {date}." when there is no active collection; its `400` line `record.badRequest`: "This record wasn't saved. Check the date first, then the amount, reference and note, and try again.") and the reworded `ownOrder` and `approveNote`; `collection.voidUnavailableRefunded`; `customerMessages.events.REFUND_COMPLETED` ("Refund sent").

## Ticket 39

`staffOrders.revise` (the Reduce or remove dialog, notices and errors), `staffOrders.contents` (tabs, Removed chip, totals labels, `{from} → {to}`), `staffOrders.historyEntry.revision`, `agreement`, `reducedChange`, `removedChange` and `changeSeparator` (between a History line's changes), `manualReview.approveContents`, `orders.totalToPay`, `orders.originally`, `orders.lines.removed` and `reduced`, and `customerMessages.events.ORDER_REVISED`.

## Ticket 43

Plan C16. `staffOrders.cancellationRequest` (button, dialog and card copy, the two reasons, the note rules and counter, the status-neutral intro ("The order’s status does not change until you record what actually happens."), the open and Failed hints, the two outcome lines, the coordination note dialog, its own `noteCheckInput` refusal text and notices), `staffOrders.chip.cancelRequested`, `delivery.cancelRequested` and `delivery.cancelRequestedWarning`, and `orders.cancel.requested`.

## Ticket 46

`account.closeAccount` ("Close account", the link on `/account`) and the new `closure` namespace for [`AccountClosure`](../src/account/AccountClosure.tsx.md): `title`, `loading`, the three bullets `noNewOrders`, `openWork` (ICU plural: none, one, other) and `deletion` (Ticket 47; ICU plural: 0 → "We delete your profile, addresses and cart straight away.", otherwise "When they finish, we delete your profile, addresses and cart.", replacing the removed `readOnly`), `password`, `submit`, `submitting`, the field errors `passwordRequired` and `passwordInvalid`, the closing warning `requested` (ICU plural; 0 reads "Your account is closing."), `viewOpen` and `retry`. Ticket 47 adds `home.accountClosed` ("Your account is closed. We deleted your profile, addresses and cart.", the notice shown on `/` after a completed closure). Reused: `errors.tooManyAttempts`, `genericError`, `accessDenied`, `checkDetails`, `cart.closing`, `checkout.closing`.
## Ticket 50

`staffReports` (title, intro, period presets and date form, range line and errors, freshness, failure copy, the five tiles with their hints and the negative-net explanation) and `staffHome.reports`.

## Ticket 48

`staffDashboard` (title, intro, freshness and failure copy, the ten queue names, "Oldest {age}" and the age units, the Waiting time table with its ICU day and hour units and the three bucket headings, and the Delivery load summary with its plural, caption, columns, truncation and empty sentence) and `staffHome.dashboard`.

## Ticket 51

`staffReports.download` ("Download CSV"), `downloadFailed` ("Couldn't download the CSV. Try again.") and `csvHint` (the one-line note under the totals).

## Ticket 49

`storefront.mostSold` ("Most Sold"), `storefront.mostSoldWindow` ("Last 30 days") and `storefront.rankLabel` ("Rank", spoken before the `#n` badge) for the homepage section. `staffReports.mostSold` holds the Reports card: `title`, `subtitle` ("rolling 30 days · nightly · delivered, paid, kept"), `loading`, `freshness` (ICU `{calculatedAt}`, `{from}`, `{to}`), `neverCalculated`, `empty`, `loadFailed`, `retry` and the four `columns` (`rank`, `product`, `saleUnit`, `units`). The access-denied copy of the card is the shared `errors.accessDenied`.

## Ticket 65

Ticket 65 adds the `language` namespace (`switchToEnglish` "English", `switchToBangla` "বাংলা"): the label of the [`LanguageSwitch`](../src/shell/LanguageSwitch.tsx.md), the same text in both catalogs because each names a language in its own script. There is no `aria-label` key: the visible text is the accessible name. [`bn.json`](bn.json.md) is the Bangla catalog.
