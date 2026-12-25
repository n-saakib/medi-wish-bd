# Frontend code architecture

This is the living code map for the current Next.js frontend. The source tree
remains authoritative; this page documents the route structure, the
server/client boundary, the shared session state and the small API client
seams.

**Last reviewed:** 2026-12-06<br/>
**Current scope:** application shell, English localization, health probe
boundary, and the Ticket 03.01 designed storefront routes: home, sign-in,
registration (Ticket 02), account with sign-out (Ticket 03 browser session),
the staff landing reached by password sign-in (Ticket 06),
the editable customer profile with password-confirmed mobile and email changes (Ticket 11),
the saved-address book (Ticket 12), the
Admin Users and roles pages (Ticket 08), including read-only Admin profile search/detail (Ticket 13) and the staff Product and Category
catalog pages (Ticket 14), including the existing Product image editor (Ticket 15)
and Admin Discounts with current effective prices and derived history (Ticket 16), plus anonymous Category and Product browsing (Ticket 17), storefront search (Ticket 19), the guest cart (Ticket 23), the account cart (Ticket 24), COD checkout with the Order placed view (Ticket 25), the signed-in Order history and Order details (Ticket 33), guest Order tracking by Tracking Number and password (Ticket 30: `/track` and `/track/order`) and support-assisted Customer account recovery (Ticket 07: the Admin card and check dialog, and public `/recover-access`). The staff
dashboard and OAuth screens are not implemented in this slice. OTP, emailed
one-time codes, self-service (OTP or emailed) password reset, email verification and the staff authenticator
(TOTP MFA and backup codes) are not in the first release.

Ticket08 adds `/admin/users` and `/admin/users/[userId]` in the staff route group. UserList and UserRoleForm use the shared session guard and `authenticatedFetch` through the bounded `lib/adminUsers` client; private username filters travel only in POST bodies and route IDs are UUIDs. The forms render one role, explicit disabled reasons, busy/error/retry states and the latest20 history entries. The session guard resolves in the browser; dynamic detail IDs are validated before any API call. Admin document responses carry no-store.

## Application dependency diagram

```mermaid
flowchart TD
    BROWSER[Browser]

    subgraph APP[src/app - Next.js routes]
        LAYOUT[layout.tsx<br/>server document shell]
        CSS[globals.css<br/>ported design tokens]
        STORE["(store)/layout.tsx<br/>store group"]
        HOME["(store)/page.tsx<br/>/"]
        ACCOUNTPAGE["(store)/account/page.tsx<br/>/account"]
        PROFILEPAGE["(store)/account/profile/page.tsx<br/>/account/profile"]
        AUTH["(auth)/layout.tsx<br/>auth group"]
        SIGNINPAGE["(auth)/sign-in/page.tsx<br/>/sign-in"]
        REGISTERPAGE["(auth)/register/page.tsx<br/>/register"]
        RECOVERPAGE["(auth)/recover-access/page.tsx<br/>/recover-access"]
        STAFFGROUP["(staff)/layout.tsx<br/>staff group"]
        STAFFPAGE["(staff)/staff/page.tsx<br/>/staff"]
        PRODUCTLISTPAGE["(staff)/staff/products/page.tsx<br/>/staff/products"]
        PRODUCTNEWPAGE["(staff)/staff/products/new/page.tsx<br/>/staff/products/new"]
        PRODUCTEDITPAGE["(staff)/staff/products/[productId]/page.tsx<br/>/staff/products/{id}"]
        CATEGORYPAGE["(staff)/staff/categories/page.tsx<br/>/staff/categories"]
        DISCOUNTPAGE["(staff)/staff/discounts/page.tsx<br/>/staff/discounts"]
    end

    subgraph AUTHF[src/auth - client]
        PROVIDER[SessionProvider.tsx<br/>shared session state]
        REDIRECT[sessionRedirect.ts<br/>browser redirect rules]
        SIGNIN[SignInForm.tsx]
        REGISTER[RegistrationForm.tsx]
        RECOVERFORM[AccountRecoveryForm.tsx]
        NOTICE[SignOutNotice.tsx]
    end

    subgraph ACCOUNTF[src/account - client]
        SUMMARY[AccountSummary.tsx]
        PROFILEFORM[ProfileForm.tsx]
    end

    subgraph STAFFF[src/staff - client]
        STAFFHOME[StaffHome.tsx]
    end

    subgraph CATALOGF[src/catalog - client]
        PRODUCTLIST[ProductList.tsx]
        PRODUCTEDITOR[ProductEditor.tsx]
        CATEGORYMANAGER[CategoryManager.tsx]
        DISCOUNTMANAGER[DiscountManager.tsx]
        DISCOUNTDIALOG[DiscountDialog.tsx]
    end
    ADMINPAGES[Admin user route wrappers]
    ADMINCOMP[UserList / UserRoleForm]
    ADMINLIB[adminUsers.ts<br/>bounded search/detail/role client]
    PROFILECOMP[ProfileSearch / UserProfileCards]
    RECOVERYCOMP[AccountRecoveryCard / AccountRecoveryDialog]
    RECOVERYLIB[accountRecovery.ts<br/>bounded recovery overview/check/completion client]
    PROFILELIB[adminProfiles.ts<br/>bounded profile search/detail client]
    STAFFGROUP --> ADMINPAGES
    ADMINPAGES --> ADMINCOMP
    ADMINCOMP --> REDIRECT
    ADMINCOMP --> PROVIDER
    ADMINCOMP --> ADMINLIB
    ADMINLIB --> SESSION
    ADMINLIB --> APIMOD
    ADMINCOMP --> PROFILECOMP
    PROFILECOMP --> REDIRECT
    PROFILECOMP --> PROVIDER
    PROFILECOMP --> PROFILELIB
    PROFILELIB --> SESSION
    PROFILELIB --> APIMOD
    ADMINCOMP --> RECOVERYCOMP
    RECOVERYCOMP --> PROVIDER
    RECOVERYCOMP --> RECOVERYLIB
    RECOVERYLIB --> SESSION
    RECOVERYLIB --> APIMOD
    CHECKOUTPAGE["(store)/checkout/page.tsx<br/>/checkout"]
    CHECKOUTVIEW[CheckoutView / OrderPlaced<br/>src/checkout]
    PLACEMENT[placementAttempt.ts<br/>sessionStorage retry id]
    CHECKOUTLIB[checkout.ts<br/>fee, binding, placement client]
    STORE --> CHECKOUTPAGE
    CHECKOUTPAGE --> CHECKOUTVIEW
    CHECKOUTVIEW --> PROVIDER
    CHECKOUTVIEW --> PLACEMENT
    CHECKOUTVIEW --> CHECKOUTLIB
    CHECKOUTLIB -->|authenticatedFetch, account| SESSION
    CHECKOUTLIB --> APIMOD
    ORDERSPAGE["(store)/account/orders/*<br/>/account/orders, /account/orders/[orderId]"]
    ORDERSVIEW[OrderHistory / OrderDetail<br/>src/orders]
    ORDERSLIB[orders.ts<br/>history client and projections]
    STORE --> ORDERSPAGE
    ORDERSPAGE --> ORDERSVIEW
    ORDERSVIEW --> PROVIDER
    ORDERSVIEW --> ORDERSLIB
    ORDERSLIB -->|authenticatedFetch| SESSION
    ORDERSLIB --> APIMOD

    subgraph SHELL[src/shell]
        SITEHEADER[SiteHeader.tsx<br/>client]
        AUTHHEADER[AuthHeader.tsx]
        STAFFHEADER[StaffHeader.tsx<br/>client]
        PARTS[Logo, Icon, Alert]
    end

    subgraph LIB[src/lib - client seams]
        SESSION[session.ts<br/>memory-only access session]
        USER[user.ts<br/>registration + profile client]
        STAFF[staff.ts<br/>staff access client]
        CATALOG[catalog.ts<br/>staff Product and Category client]
        DISCOUNTS[discounts.ts<br/>bounded discount client]
        PROFILE[profile.ts<br/>editable profile client]
        IDENTIFIERS[identifiers.ts<br/>profile email format]
        APIMOD[api.ts<br/>request, timeout, bounded errors]
        HEALTH[health.ts<br/>health response probe]
    end

    DISCOUNTPAGE --> DISCOUNTMANAGER
    DISCOUNTMANAGER --> PROVIDER
    DISCOUNTMANAGER --> STAFF
    DISCOUNTMANAGER --> DISCOUNTDIALOG
    DISCOUNTMANAGER --> DISCOUNTS
    DISCOUNTDIALOG --> DISCOUNTS
    DISCOUNTDIALOG --> CATALOG
    DISCOUNTS --> SESSION
    DISCOUNTS --> APIMOD

    I18N[src/i18n/request.ts + locale.ts + messages/bn.json and en.json]
    API[Spring Boot API<br/>127.0.0.1:8080 by default]
    TESTS[tests + tools<br/>unit, integration and health probe]

    BROWSER --> LAYOUT
    LAYOUT --> I18N
    LAYOUT --> CSS
    LAYOUT --> PROVIDER
    LAYOUT --> STORE
    LAYOUT --> AUTH
    STORE --> SITEHEADER
    STORE --> HOME
    STORE --> ACCOUNTPAGE
    STORE --> PROFILEPAGE
    PROFILEPAGE --> PROFILEFORM
    SUMMARY -->|Edit profile| PROFILEPAGE
    PROFILEFORM --> REDIRECT
    PROFILEFORM --> PROVIDER
    PROFILEFORM --> IDENTIFIERS
    PROFILEFORM --> PROFILE
    PROFILE -->|authenticatedFetch| SESSION
    PROFILE --> APIMOD
    AUTH --> AUTHHEADER
    AUTH --> SIGNINPAGE
    AUTH --> REGISTERPAGE
    AUTH --> RECOVERPAGE
    LAYOUT --> STAFFGROUP
    STAFFGROUP --> STAFFHEADER
    STAFFGROUP --> STAFFPAGE
    STAFFGROUP --> PRODUCTLISTPAGE
    STAFFGROUP --> PRODUCTNEWPAGE
    STAFFGROUP --> PRODUCTEDITPAGE
    STAFFGROUP --> CATEGORYPAGE
    STAFFPAGE --> STAFFHOME
    PRODUCTLISTPAGE --> PRODUCTLIST
    PRODUCTNEWPAGE --> PRODUCTEDITOR
    PRODUCTEDITPAGE --> PRODUCTEDITOR
    CATEGORYPAGE --> CATEGORYMANAGER
    STAFFHOME --> REDIRECT
    STAFFHEADER --> PROVIDER
    STAFFHOME -->|fetchStaffAccess via provider authenticatedFetch| STAFF
    PRODUCTEDITOR --> STAFF
    PRODUCTLIST --> CATALOG
    PRODUCTEDITOR --> CATALOG
    CATEGORYMANAGER --> CATALOG
    CATALOG -->|authenticatedFetch| SESSION
    CATALOG --> APIMOD
    CATALOG -->|authenticated staff catalog and pricing routes| API
    STAFF --> APIMOD
    HOME --> NOTICE
    ACCOUNTPAGE --> SUMMARY
    SIGNINPAGE --> SIGNIN
    REGISTERPAGE --> REGISTER
    RECOVERPAGE --> RECOVERFORM
    RECOVERFORM --> RECOVERYLIB
    SITEHEADER --> PARTS
    AUTHHEADER --> PARTS
    SIGNIN --> REDIRECT
    REGISTER --> REDIRECT
    SUMMARY --> REDIRECT
    REDIRECT --> PROVIDER
    SIGNIN --> PROVIDER
    REGISTER --> PROVIDER
    NOTICE --> PROVIDER
    SUMMARY --> PROVIDER
    SITEHEADER --> PROVIDER
    PROVIDER --> SESSION
    REGISTER -->|registerUser| USER
    SUMMARY -->|loadUserProfile via provider authenticatedFetch| USER
    USER -->|authenticatedFetch| SESSION
    REGISTER -->|errorMessageKey| APIMOD
    SIGNIN -->|errorMessageKey| APIMOD
    SESSION --> APIMOD
    USER --> APIMOD
    SESSION -->|csrf/login/refresh/logout<br/>user, staff and profile routes with Bearer| API
    USER -->|POST /api/auth/register| API
    HEALTH -->|GET /actuator/health/*| API
    TESTS --> PROVIDER
    TESTS --> USER
    TESTS --> SESSION
    TESTS --> HEALTH
```

`layout.tsx`, the route-group layouts, the page files, `request.ts` and message
loading run on the server side of the Next.js boundary, with store routes rendered at request time through `connection()` (their HTML is never cached; since Ticket 20 the public catalog reads behind them (five with Ticket 49) are, see [Ticket 20 catalog data cache](#ticket-20-catalog-data-cache)); auth and staff entry shells are statically generated, and UUID detail routes remain dynamic. `AuthHeader` and `Logo` have no client directive and
render on the server inside the auth layout. `SessionProvider`, the forms,
`SignOutNotice`, `AccountSummary`, `SiteHeader`,
`StaffHome`, `StaffHeader`, `ProductList`, `ProductEditor`, `CategoryManager` and `Alert` are client components
because they own state, browser events, focus or navigation. `(store)`,
`(auth)` and `(staff)` are route groups, so they add no URL segment. The
`/staff/*` responses carry `Cache-Control: no-store` from `next.config.ts`.

## Session state and redirects

The root layout mounts one `SessionProvider` above all three route groups, so the
state survives client-side navigation between them. The provider is the only
React consumer of `src/lib/session.ts`; forms, the header and the account page
read it through `useSession`.

```mermaid
sequenceDiagram
    participant V as Visitor
    participant R as Page (component + sessionRedirect)
    participant P as SessionProvider
    participant S as src/lib/session.ts
    participant U as src/lib/user.ts
    participant A as Spring Boot API

    V->>R: open any page
    R->>P: read state (restoring, so no redirect yet)
    P->>S: restoreSession (once per page load)
    S->>A: Same-origin exclusive lock, CSRF bootstrap and refresh cookie
    A-->>S: rotated session, 204 without a cookie, or 401 for an expired one
    S-->>P: profile, none (204), or error (401 = sessionExpired, other = restoreError)
    P-->>R: restoring ends and the guard picks a target or stays

    alt register on /register
        V->>R: submit username, mobile, optional email, password
        R->>U: registerUser (blank email omitted)
        U->>A: POST /api/auth/register
        A-->>U: 201 (body not read) or bounded error code
        Note over R,U: an error shows one alert and stops here
        R->>P: signIn with the same username and password
        Note over R,P: success - guest guard opens /account<br/>failure - accountCreated notice and replace /sign-in
    else sign in on /sign-in
        V->>R: submit identifier and password
        R->>P: signIn(identifier, password)
        P->>S: signIn
        S->>A: POST /api/auth/login with credentials include
        A-->>S: SessionResponse + refresh cookie
        S-->>P: public profile, access token kept in module memory
        Note over R,P: guest guard opens /account
    else profile on /account
        R->>U: loadUserProfile(provider authenticatedFetch)
        U->>P: authenticatedFetch GET /api/user/me
        P->>S: authenticatedFetch (refreshes first without a token)
        S->>A: GET /api/user/me with Bearer token
        A-->>S: profile, or 401 then one refresh and one retry
        Note over R,P: profile shows the card, another error shows a generic alert<br/>a second 401 expires the session and the guard opens /sign-in
    else sign out on /account
        V->>R: press Sign out
        R->>P: signOut
        P->>S: signOut (token cleared locally first)
        S->>A: POST /api/auth/logout
        Note over R,P: signedOut or signOutError notice<br/>account guard opens / and SignOutNotice announces it<br/>signOutError offers Try again, which signs out again
    end
```

`sessionRedirect` is a pure function of the guard and the provider state:

- nothing moves while the restore is running, because the refresh credential
  is an HttpOnly cookie on the API origin and the session is known only in the
  browser;
- the `account` guard sends signed-out visitors to `/sign-in`, sends them to `/`
  right after a sign-out (`signedOut` or `signOutError`), and stays put while
  sign-out is pending;
- a signed-in session has one home page: `/staff` when the session has staff
  access and `/account` otherwise. The `guest` guard (sign-in and
  registration) sends signed-in users there, so sign-in success lands without
  an explicit navigation in the form;
- the `staff` guard sends Customer sessions to `/account` and signed-out
  visitors to `/sign-in`; `account` admits every signed-in session.

Redirects use `router.replace` with fixed paths; no identifier, credential or
token is placed in a URL. The store header renders no account link until the
restore finishes. The provider clears local state even when the server
sign-out fails, because the session client drops the in-memory token before it
calls the API.

## Session client seam

`src/lib/session.ts` is the only browser holder of access credentials. It
keeps the access JWT in module memory, never in storage, URLs or logs, and
reaches the API through `src/lib/api.ts`, which gives every request
`no-store` (only the storefront's five cached catalog reads opt out, Ticket 20; Ticket 49 added the fifth),
`redirect: 'error'`, a 10-second operation timeout and a bounded
`ApiError` (code and status only). Sign-in, refresh and logout hold one
same-origin exclusive Web Lock from the CSRF bootstrap until the response is
read, so tabs apply refresh-cookie rotations in order. Web Locks exist only in
a secure context; without them, as over plain HTTP at a LAN address, a
module-level promise chain serializes the same operations within the tab only.
Epochs discard results that a sign-out or a dropped token made stale.

A refresh `204` means no refresh cookie (signed out) and a `401` means an
expired or revoked one. `authenticatedFetch` refreshes first when no token is
in memory, and refreshes and retries once after a `401`, closing the unread
reply first; a `401` after that single refresh ends the session. The provider
wraps it, so that final `401` also clears the profile and shows the
session-expired notice.

The mounted UI calls `signIn`, `restoreSession`, `signOut` and
`authenticatedFetch` through the provider. `/account` loads
`GET /api/user/me` with `loadUserProfile` through the provider's
`authenticatedFetch`, and registration calls `registerUser`. Forms turn error
codes into `messages/en.json` copy with `errorMessageKey`; the API's own
message text is never shown.

Staff access comes from the same seam. Login, refresh and `GET /api/user/me`
return the user's `role`; `MODERATOR` and `ADMIN` mark a staff session, while
`CUSTOMER` and `DELIVERY_PERSON` do not, and a missing or unknown role fails the
sign-in or restore with `INVALID_RESPONSE`. No extra request is sent. The
provider records only the `staff` flag; staff pages that need the roles or the
Super Admin flag load `GET /api/staff/me` through `staff.ts`. Staff sign in with
a password only.

## Editable profile seam

The profile route loads GET `/api/user/me/profile` (username, full name, mobile, email, date of birth, account state and version), then sends full name, email, mobile, date of birth and the loaded version on PUT, with `currentPassword` required when the normalized email or the trimmed mobile changes. A mobile change applies immediately. A successful save replaces the baseline and focuses the success notice; CURRENT_PASSWORD_INVALID marks the password field, DUPLICATE_USER and TOO_MANY_ATTEMPTS use bounded alerts and STALE_UPDATE offers Reload. Username is text.

One in-flight marker excludes competing profile commands. The provider publishes a reducer-owned generation on session transitions, while refresh leaves it stable. The form hides old data and drops late answers when that generation changes, including sign-out followed by sign-in with the same user object. ACCOUNT_CLOSING disables fields and commands while leaving the profile readable.

## Module responsibilities

| Module | Responsibility | Boundary |
| --- | --- | --- |
| `src/app/layout.tsx` | Root HTML shell, metadata title template, `NextIntlClientProvider` and the single `SessionProvider`. | Server component boundary. |
| `src/app/(store)/*` | Store layout with `SiteHeader`; home page (`/`), Category directory/detail (`/categories`, `/categories/[categoryId]`), Product detail (`/products/[productId]`), cart (`/cart`), checkout (`/checkout`, Ticket 25), account page (`/account`), profile editor (`/account/profile`), address book (`/account/addresses`) Order history (`/account/orders`, `/account/orders/[orderId]`, Ticket 33) and guest tracking (`/track`, `/track/order`, Ticket 30). | Public catalog routes load anonymous data on the server; account route files compose guarded client components. |
| `src/app/(auth)/*` | Auth layout with `AuthHeader` and centered card; sign-in (`/sign-in`), registration (`/register`) and support-assisted recovery completion (`/recover-access`) pages. | Server route files composing client components. |
| `src/app/(staff)/*` | Staff layout with `StaffHeader`; `/staff`, Products list/new/edit and Categories routes. | Server route files compose client components; edit reads `useParams` in the browser. |
| `src/app/globals.css` | Design tokens and component styles ported from `agent-docs/ui-design/assets/styles.css`, limited to the current pages. | Global stylesheet. |
| `src/auth/` | Session provider and reducer, redirect rules, sign-in and registration forms, sign-out notice. | Client UI and state; network only through `src/lib`. |
| `src/checkout/` | `/checkout` view (guest or account cart, saved or typed address, Summary, Place order with retry lock), Order placed view (Tracking Number, once-only guest password, save address), the Delivery Fee hook and the placement retry memory. | Client UI; requests only through `lib/checkout.ts`, `cartQuote.ts`, `addresses.ts` and the provider; only `{v, placementId, mode}` is stored. |
| `src/orders/` | Ticket 33 Order history (20 per page, Previous/Next, page in component state) and Order details (stored lines, Delivery, Total, "Delivery and history" disclosure, one not-found view); Ticket 30 guest tracking form and tracked Order view, reusing the shared `OrderSnapshot`. | Client UI; account views are account-guarded and keyed by session generation, requesting through `lib/orders.ts` and the provider; guest tracking requests only through `lib/guestTracking.ts`. |
| `src/lib/guestTracking.ts` | `POST /api/guest-orders/lookup` (`204` opened; `401`, `429`, `400` refusals), `GET` and `DELETE /api/guest-orders/current` with the strict tracked-Order projection (the detail without `id`), and the client shape checks (plan D7). | Public `apiRequest` with credentials and CSRF; access is the HttpOnly `MW_GUEST_ORDER` cookie only; nothing is logged or stored. |
| `src/lib/orders.ts` | `GET /api/user/me/orders?page=` and `GET /api/user/me/orders/{id}` with strict list and detail projections (`PLACED`/`CONFIRMED` status, `COD` only, 1–50 lines, 64 KiB detail bound; the tracked-Order projection shares the checks); a malformed id or `404` is `notFound`. | Calls go through `authenticatedFetch`; nothing is logged or stored. |
| `src/lib/checkout.ts` | Delivery Fee read, guest binding, guest and account placement, strict placement projection, conflict reading and exact-paisa total. | Guest calls carry CSRF and the binding cookie; account calls go through `authenticatedFetch`; no body is logged or stored. |
| `src/account/` | Account summary, editable profile and saved-address book; dirty drafts, optimistic versions, stale reload and closure state. | Client UI; calls use `user.ts`, `profile.ts` or `addresses.ts` through the provider. |
| `src/staff/` | Staff landing: loads `GET /api/staff/me` for a staff session and shows the username, role, Super Admin label and role-appropriate links (Users and roles for Admins; Products and Categories for Admins and Moderators). | Client UI; the call goes through `staff.ts` and the provider. |
| `src/catalog/` | Products table and filters, Product new/edit forms, image management, separate Admin pricing form, inline Categories manager and Admin Discounts. | Client UI; every route waits for a staff session and uses the catalog, image or discount client through the provider. |
| `src/admin/` | Roles-default User pages, explicit Profiles search, read-only Profile/Addresses cards and the Account recovery card with its check dialog. | Staff client guard; current Admin authorization remains enforced by the API; pending sign-out hides profile search/detail data immediately. |
| `src/storefront/` | Anonymous catalog views, Category navigation, Product details/gallery, server loaders and the per-request catalog key (`catalogVersion.ts`). | Server catalog reads with bounded failure/not-found behavior; no authenticated profile data. |
| `src/shell/` | Store, auth and staff headers, logo, decorative icons, the alert component and the shared dialog focus trap (`trapFocus`). | Presentation; `SiteHeader` reads session state. |
| `src/lib/api.ts` | Base URL, request defaults (`no-store` unless a caller opts into `{ revalidate }`), 10-second timeout with a per-call override, 16 KiB default JSON bound with a caller-specified larger success bound, `ApiError` and error-code-to-copy key. | Shared HTTP boundary for the API clients. |
| `src/lib/session.ts` | Login, CSRF bootstrap, role-derived staff access, memory-only access token, cross-tab cookie-mutation Web Lock, refresh single-flight, restore (`204` none, `401` expired), Bearer requests with one refresh and retry, epoch invalidation and logout. | Injectable browser session seam; refresh credentials remain cookie-backed. |
| `src/lib/user.ts` | Registration (any `201` succeeds) and the `GET /api/user/me` profile through `authenticatedFetch`, with field projection. | Network seam to the backend; no credential persistence. |
| `src/lib/accountRecovery.ts` | Recovery code normalization, strict overview/check projections, the Admin `GET`/`POST /api/admin/users/{id}/account-recovery` and the public `POST /api/auth/account-recovery/complete` (`204` only). | Admin calls go through `authenticatedFetch`; completion uses public `apiRequest`; a code is returned once and never stored. |
| `src/lib/profile.ts` | Seven-field profile projection and GET/PUT profile with strict expected statuses; PUT carries the mobile and an optional current password. | Caller-owned authenticated network seam; no identifier URLs. |
| `src/lib/identifiers.ts` | Accepted ASCII dot-atom email validation for new profile input. | Pure function; the backend remains authoritative. |
| `src/lib/staff.ts` | `GET /api/staff/me` through `authenticatedFetch`, with bounded projection of username, roles and Super Admin flag. | Network seam to the backend. |
| `src/lib/catalog.ts` | Staff Product/Category reads and commands through `authenticatedFetch`, strict response projections, BDT string formatting and client UUIDs. | Catalog and pricing routes are separate; valid 50-item success pages use a 256 KiB response bound. |
| `src/lib/health.ts` | Parallel liveness/readiness probe with bounded result states and timeout. | Operational probe seam. |
| `src/i18n/request.ts`, `src/i18n/locale.ts` | Ticket 65: pick `bn` (default) or `en` from the `NEXT_LOCALE` cookie, else the test-only `MEDI_WISH_DEFAULT_LOCALE`, never `Accept-Language`, and load that catalog whole. | Server localization boundary. |
| `src/shell/LanguageSwitch.tsx` | One button in the four headers that writes the cookie and refreshes the route. | Only writer of the locale cookie. |
| `src/lib/digits.ts` | `latinDigits` and IME-safe `digitHandlers`: typed numeric fields hold and send Latin digits; passwords and search text are never touched. | Client input boundary. |
| `messages/bn.json`, `messages/en.json` | User-visible strings (`bn` is the full Bangla translation of `en` (Ticket 65 T3); Bangla money, dates and numbers are formatted with `Intl` by `formatTaka`, `formatDateTime`, `formatDate`, `formatMonth` and `useFormatter`) — by feature namespace (`metadata`, `header`, `home`, `signIn`, `register`, `account`, `profile`, `addresses`, `staffHome`, `adminUsers`, `adminProfiles`, `accountRecovery`, `recoverAccess`, `catalog`, `categories`, `productImages`, `discounts`, `storefront`, `errors`). | Externalized message source, including the BDT symbol. |
| `tests/` and `tools/` | Exercise the API seams, provider and redirect rules, mounted pages' components (with real session clients over the shared `fakeApi` routes), health integration and the supported probe path. | Verification boundary; synthetic data only. |

## Frontend safety rules

- Keep credentials, tokens, personal data and
  order data out of browser storage, URLs, logs and ordinary error text. The one
  checkout exception is `sessionStorage['mediwish.checkout']`, which holds only
  `{v, placementId, mode}` so a lost answer can be retried without a second
  Order; the guest password and Tracking Number live only in component state.
- Order history (Ticket 33): the details URL carries only the opaque Order
  UUID as its last path segment; a Tracking Number never enters a URL, a
  query or the document title ("Order details").
- Guest tracking (Ticket 30): the Tracking Number and password travel only in
  the lookup's POST body; the form uses `method="post"` with nameless inputs and
  `autocomplete="off"`, the password is held in component state only and cleared
  on a mismatch, and access is the HttpOnly cookie, so `/track/order` carries no
  identifier.
- Keep backend errors bounded to a code and status, and show only the
  `messages/en.json` copy chosen for the code, never the API's message.
- Keep `session.ts`, `user.ts`, `catalog.ts` and `health.ts` injectable through their fetch or
  cookie options, and `SessionProvider` injectable through its `source`, so
  unit tests do not require a running backend; reserve real API behavior for
  integration/browser checks.
- Keep all user-visible strings in `messages/`, render alerts only when they
  occur, and move focus to notices that replace the page's context.
- Log only fixed text. The one log line in frontend source is the Ticket 20
  WARN `catalog version unavailable; serving uncached` (a constant, one per
  available-to-unavailable transition, never per request); a new log line must
  likewise carry no URL, query, cache key, id, search text, token or error detail.
- Only the five public catalog reads (Ticket 49 added Most Sold) may use Next's shared data cache, and only
  through `createStorefrontClient({ cacheKey })`; never cache an authenticated,
  account, staff, search, price or version call.

## Update checklist

Update this page whenever a route, route group, server/client boundary,
component, library API, message namespace, network contract or test/tool
boundary changes. Keep the diagrams aligned with the current source and tested
behavior. Add future OTP or order nodes only when their
implementation and contract are actually introduced.

## Ticket 15 image flow

`src/catalog/ProductImages.tsx` adds the accepted Images card to an existing Product editor. It uses the current session client through `src/lib/productImages.ts`; one pending command disables controls and the upload retry retains its original UUID, File, description and replacement identity. Metadata saves carry the displayed image version, and Make main image carries the entire displayed order as its stale-update precondition. Loading/error states, native dialog confirmation and focus targets follow the staff edit design.

`ProductImage.tsx` provides dimensions, alt text and an accessible failure placeholder through `next/image`. `src/lib/imageConfig.ts` defines the optimizer's exact API-origin/public-image path boundary; Next's image settings disallow local paths and redirects, retain no disk cache and cap cache lifetime at60seconds. It produces WebP for display while uploads remain PNG/JPEG only. The delivered Ticket 17 public Product detail page renders its gallery through `src/storefront/ProductDetailsView.tsx`.

## Ticket 18 homepage Offers

`/` renders `HomeOffers` after `HomeCategories`. It is a server component: `discountedProductsOrNull()` in `src/storefront/loaders.ts` calls the anonymous `discountedProducts()` read of `src/lib/storefront.ts` (`GET /api/discounted-products`, at most five discounted public cards already in display order) without React caching, and returns `null` on any failure. The section reuses the shared `ProductCard` and existing grid styles, keeps API order, and renders nothing when the list is empty or unavailable, so the page still answers 200. No browser-side request is added.

## Ticket 16 discount flow

`/staff/discounts` is a server metadata/route wrapper over `DiscountManager`. The Admin view owns list status/page/counts and refresh; `DiscountDialog` owns one create/edit/end interaction and target-picker state. `discounts.ts` projects bounded API responses and passes exact commands through the session seam. Unknown create outcomes retain the original command and UUID until identical retry or cancel/refresh. Catalog Product/history projections and displays consume the backend's effective price and applied discount; browsers never perform customer-price arithmetic. Focused unit tests protect error recovery, stale reads, field focus, request bodies and current-price/history copy. Real HTTP and browser acceptance remain separate verification gates.

Ticket 12: /account/addresses uses AddressBook and AddressDialog in src/account plus the strict src/lib/addresses.ts HTTP projection. The page uses the account guard, remounts per session generation and serializes commands. The server owns cap, default successor and calendar allowance; the client displays returned numbers and reconciles ambiguous or stale results without persisting personal data.

## Admin profile reads (Ticket 13)

`UserList` retains the default role-management list and adds accessible Roles/Profiles mode pills in local state. `ProfileSearch` sends no profile request until an explicit search, classifies one username/mobile/email field and sends filters only in POST JSON. The API returns contact-free summaries; a stable denial callback avoids repeat audit-producing requests on unrelated parent renders. Search/retry clears old rows, paging retains keyboard focus and effect cleanup ignores late answers.

`UserRolePage` keys the existing role form and its `UserProfileCards` child by UUID. The optional form slot mounts only after role detail succeeds, placing read-only Profile/Addresses cards above Role. Profile detail has its own API authorization, projection and late-response guard. A stale role Reload remounts cards once and preserves heading focus; failed role saves leave cards visible. Only profile access denial focuses its alert. The Admin contract omits address versions, all profile/address commands and undeveloped orders/session panels.

`lib/adminProfiles.ts` owns classification, summary/page/detail/address projections and authenticated search/detail reads. It bounds legacy profile columns and normalized saved-address fields, drops unknown keys and accepts zero to three unique addresses with at most one default. It reuses bounded HTTP errors and shared UUID/role predicates without widening the Ticket 08 client. English strings use `adminProfiles`, existing `adminUsers` copy and shared staff role names. Existing design classes suffice; no CSS or dependency changes are needed.

## Support-assisted account recovery (Ticket 07)

`UserRolePage` mounts `AccountRecoveryCard` after the profile cards in the role form's slot, so it loads only after the Admin-only role detail succeeds; the API still authorizes it, and a denial renders nothing. The card shows eligibility, a live code's expiry and up to 20 history rows, and opens `AccountRecoveryDialog` for one check per opening under one `commandId`. The dialog takes the Admin's own password, maps each bounded error to a field or dialog alert, and holds an issued code only in its own state until Done or Escape unmounts it; the card then reloads in place. `/recover-access` renders `AccountRecoveryForm`, which validates and normalizes the input, posts it once through the public completion and replaces itself with a Sign in link on success. `lib/accountRecovery.ts` owns the projections and the three requests; no code, password or contact is stored, logged or put in a URL.

## Ticket 19 search flow

Header box → store → debounced hook → `POST` → cards. [`HeaderSearch`](src/storefront/HeaderSearch.tsx.md) (a client component in the store header, searching only while its input has focus) writes the raw text to [`searchState`](src/storefront/searchState.ts.md), a module-level store read through `useSyncExternalStore` and mirrored in one `sessionStorage` entry, `mediwish.search`, so a reload keeps the query, filters and page while a new tab starts empty. [`SessionProvider`](src/auth/SessionProvider.tsx.md) calls `clearSearch` when a session ends (sign-out start, an expired restore, a protected request still `401`), so the next person on a shared device starts empty. [`SearchResults`](src/storefront/SearchResults.tsx.md) on `/search` reads the same store, so the header text, the selects and the pager all drive one request. [`useProductSearch`](src/storefront/useProductSearch.ts.md) waits 250 ms, sends nothing below 2 characters, aborts the request in flight on a new input and drops any answer that is not for the latest input. [`productSearch.ts`](src/lib/productSearch.ts.md) sends the text only in the JSON body of an anonymous `POST /api/products/search` (`credentials: 'omit'`) and validates the page with the browser-safe card guards in [`publicCards.ts`](src/lib/publicCards.ts.md); `apiRequest` links the caller's signal to its own timeout controller.

Nothing is in the URL (accepted decision S1): the text is a medicine search, so it stays out of page and request URLs, links, history, cookies, `localStorage`, logs and errors. `/search` is always exactly that path, has `noindex`, uses Previous/Next buttons, and its server part only loads the listable categories. The cost is that searches cannot be shared as links and need JavaScript.

## Ticket 20 catalog data cache

Store pages stay dynamic (`connection()`, `private, no-cache, no-store` HTML); only their **data** is cached, in Next's server data cache with the previous caching model (`fetch(url, { next: { revalidate: 600 } })`; no Cache Components, `'use cache'`, `unstable_cache`, tags, route handlers or CDN headers).

Flow: a store loader → [`loadCatalogKey()`](src/storefront/catalogVersion.ts.md) (React `cache()`, one uncached `GET /api/catalog/version` per document request, 2 s timeout) → `createStorefrontClient({ cacheKey })` → the five reads with `?cv={generation}.{version}.{businessDate}`. Every committed catalog command increments the version in its own transaction and the Dhaka business date is in the key, so an edit, deactivation, Discount, image or Category change is visible on the next page request and a Discount starting at midnight on the first request after it. Each link prefetch of a Product page runs `generateMetadata` and so adds one version read and one cached data read (accepted, U7).

| Class | Calls | Cached |
| --- | --- | --- |
| Public catalog data | `GET /api/categories`, `/api/categories/{id}/products?page=`, `/api/products/{id}`, `/api/discounted-products`, `/api/most-sold-products` (Ticket 49) | Next server data cache, memory only, versioned key, 600 s backstop |
| Public, always fresh | `GET /api/catalog/version`, `POST /api/products/search`, `GET /api/products/{id}/price`, `POST /api/cart/quote` (Ticket 23, sent from the browser), `GET /api/checkout/delivery-fee` (Ticket 25, sent from the browser) | No (`no-store`) |
| Public image | `/api/public/product-images/*` | Existing `public, max-age=60` and the image optimizer (unchanged) |
| Private | `/api/auth/*`, `/api/user/*`, `/api/staff/*`, `/api/admin/*`, `/api/checkout/guest-binding` and `/api/checkout/guest-orders` (Ticket 25, CSRF and the binding cookie); `/api/user/me/orders*` (Ticket 33, read in the browser); `/api/guest-orders/*` (Ticket 30, CSRF and the access cookie) | No (`no-store`) |
| HTML/RSC pages | every site route | No (dynamic; `no-store` header on `/staff`, `/admin`, `/track` and `/track/*`) |

**Lifetimes.** A catalog entry is used until its key changes (catalog command, new business date, new database generation). `revalidate: 600` is only a backstop for a write path that forgot to bump the version: an entry has no hard expiry, and once older than 600 s it is still served until the first request after that finishes a background refresh. Version, search and price reads: 0 s. Images: 60 s (D12). Pages already open in a browser keep what they show until reloaded or navigated; client-side link navigation re-renders on the server (`staleTimes.dynamic` 0), back/forward reuses the router cache.

**Memory only (U5).** `next.config.ts` sets `experimental.isrFlushToDisk: false`, an experimental flag that is undocumented in Next 16.5.3 (only `config-schema.js` accepts it). Entries live in the per-process LRU (`cacheMaxMemorySize`, default 50 MB, counted as JSON with a base64 body) and a restart empties it. Old-version entries leave only when the LRU is full, so resident memory grows toward the 50 MB limit and stays there by design; that is not a leak. An entry larger than the limit is skipped with a Next warning. Each instance has its own cache (more misses, never stale).

**Exact init and guard.** Next's fetch-cache key covers URL, method, every header except trace headers, `mode`, `redirect`, `credentials` and `cache`, so the cached init is fixed (`Accept` only, `redirect: 'error'`, `credentials: 'omit'`, no `cache`) and `no-store` is never combined with `revalidate` (Next would ignore both). Next would cache a fetch carrying `Authorization` or `Cookie`, so `assertPublicCatalogRead` throws in every environment unless the read is anonymous and one of the five paths (E7). A cached 200 replays its stored headers, including an old `X-Request-ID`; nothing may rely on it.

**Failure semantics.**
- Next stores only status 200, so a 404 (e.g. a deactivated Product) or 5xx is never reused.
- E8: Next stores every 200 before the client's 256 KiB bound and projection run. A cached read that fails with `INVALID_RESPONSE` is retried once with `no-store` and the retry is used; the bad entry stays at its key until the next version, date or the 600 s backstop, and each request meanwhile pays one extra upstream read. A background refresh of a stale entry runs without our abort signal, so it has no timeout, size limit or validation and can store a bad 200 nobody saw; the same retry covers the next request.
- E9: any version-read failure (non-200 including 404, network, timeout, malformed body) gives no key and the request renders uncached (today's behaviour). The 2 s timeout bounds a hung API; data reads keep 10 s.
- Per-key lock: on a miss Next holds an in-process lock per key until the body is read and stored, so concurrent first requests share one upstream read, but if that read is slow every waiter for the key waits (and times out) with it.

**Logging pattern (E9).** `catalogVersion.ts` logs `console.warn('catalog version unavailable; serving uncached')` once per available-to-unavailable transition, held in one module flag; the text is a constant with nothing appended. Next's own `Failed to set fetch cache` warning, printed when an upstream body fails part-way, includes the full fetch URL (with `cv`); it is a framework line outside this rule.

## Ticket 23 guest cart flow

Card or Product page → store → `/cart` → quote. [`cartStore`](src/cart/cartStore.ts.md) is a module-level store read through `useSyncExternalStore` (server snapshot `null`) and mirrored in one `sessionStorage` entry, `mediwish.cart`, holding per line the Product id, quantity and the price, name and Sale Unit last shown. [`ProductCard`](src/storefront/ProductCard.tsx.md) is a shared component without a `'use client'` directive (server pages render it, and so does the client `SearchResults`) and renders the client island [`AddToCartButton`](src/cart/AddToCartButton.tsx.md) with serializable props; [`ProductDetailsView`](src/storefront/ProductDetailsView.tsx.md) renders [`AddToCartForm`](src/cart/AddToCartForm.tsx.md); [`SiteHeader`](src/shell/SiteHeader.tsx.md) renders [`CartLink`](src/cart/CartLink.tsx.md). None of them calls the API.

[`CartView`](src/cart/CartView.tsx.md) on `/cart` sends only ids and quantities through [`cartQuote.ts`](src/lib/cartQuote.ts.md) (anonymous `POST /api/cart/quote`, `credentials: 'omit'`, 256 KiB bound), 300 ms after the lines change, on tab visibility and 5 s after the Asia/Dhaka midnight after `pricedOn` (retried each minute, at most 10 times, while the API still answers the old date); a newer request aborts the older one, and each request has its own generation, so only the answer to the latest one settles the page. The quote must answer the request line for line. All amounts shown are the quote's; `acknowledgePrices` then stores the quoted prices so a change is reported once, and the notice stays for the visit. [`SessionProvider`](src/auth/SessionProvider.tsx.md) calls `clearCart` next to `clearSearch` at sign-out only; an expired session keeps the cart.

## Ticket 24 account cart flow

Two stores, one hook (E1). The guest [`cartStore`](src/cart/cartStore.ts.md) now saves `{"v":2,"mergeId","lines"}` (a version 1 value is still read); the merge id is a `crypto.randomUUID()` that changes whenever the selection changes, so a merge retried after a lost answer is replayed by the API rather than applied twice (E2, E3). [`accountCartStore`](src/cart/accountCartStore.ts.md) is a second module-level store holding the signed-in Customer's server copy for one session generation. [`useActiveCart`](src/cart/useCart.ts.md) picks the account store while `profile` is set and no sign-out is pending, otherwise the guest store; [`AddToCartButton`](src/cart/AddToCartButton.tsx.md), [`AddToCartForm`](src/cart/AddToCartForm.tsx.md), [`CartLink`](src/cart/CartLink.tsx.md) and [`CartView`](src/cart/CartView.tsx.md) all use it, so no component knows which cart it shows.

[`AccountCartSync`](src/cart/AccountCartSync.tsx.md), mounted once in the root layout inside `SessionProvider`, starts each new session generation: with guest lines it sends one `POST /api/user/me/cart/merges` (ids and quantities only) and, on success, clears the guest cart when its merge id is unchanged and stores the outcome as the [merge notice](src/cart/mergeNotice.ts.md) (`mediwish.cartMerge`, shown once on `/cart`); without guest lines, or after a failed merge, it reads `GET /api/user/me/cart`. It reads the cart again when the tab becomes visible; `/cart` also reads it at the Asia/Dhaka midnight after `pricedOn` (E11). Signing out resets the store and clears the guest cart and the merge notice; an expired session clears the merge notice only.

Edits are optimistic and sent one at a time as absolute quantities (`PUT …/lines/{id}` `{quantity}`, `DELETE …/lines/{id}`; E6, E13). While one is pending, changed lines hide their totals and the summary is `aria-busy`. Each answer carries a request number and only one newer than the last applied is used (Rec-4). A failure drops queued edits: `ACCOUNT_CLOSING` locks the cart (controls `aria-disabled`, a notice on `/cart`), `CART_FULL` and any other failure reload the server copy, and the reason shows under the control that asked (on `/cart`, another failure is an update notice). Every applied answer's `accountState` sets the lock too (accepted 2026-12-06), so a closing account is read-only from its first read, before any refused write, and a later `ACTIVE` answer lifts it. `/cart` compares each AVAILABLE line's `price.price` with `seenPrices` (E10), announces a change for the visit and calls `PUT …/seen-prices` once per set of unseen prices. All calls go through the session's `authenticatedFetch` (one refresh and retry on `401`) through [`accountCart.ts`](src/lib/accountCart.ts.md), whose projection checks the whole answer before anything is shown. No cart content, Product id or merge id is logged.

## Ticket 25 checkout flow

`/cart` → `/checkout` → Order placed. [`CartView`](src/cart/CartView.tsx.md) reads the Delivery Fee in the browser through [`useDeliveryFee`](src/checkout/useDeliveryFee.ts.md) and shows Delivery, Total and **Checkout** once the cart has a settled AVAILABLE line. [`CheckoutView`](src/checkout/CheckoutView.tsx.md) waits for the session restore, then uses the tab's cart (quoted as on `/cart`) for a guest or the [account cart store](src/cart/accountCartStore.ts.md) for any signed-in role; the form is keyed by mode and session generation, so a session change starts it again.

Place order sends the ids, quantities, address (typed, or a saved id) and the Total shown as `expectedTotal` through [`checkout.ts`](src/lib/checkout.ts.md). A guest first gets a CSRF token and the HttpOnly binding cookie (`POST /api/checkout/guest-binding`), then posts `/api/checkout/guest-orders`; an account posts `/api/user/me/orders` through `authenticatedFetch`. The `placementId` is kept by [`placementAttempt`](src/checkout/placementAttempt.ts.md) in `sessionStorage['mediwish.checkout']` (in memory when storage is blocked) until the API proves the outcome: `201`, `200` replay or `409 PLACEMENT_CONFLICT`. A network error, `5xx` or unreadable answer locks the form on the submitted body, and **Try again** resends exactly it. A guest placement over the API's limit (Ticket 78, `429` `TOO_MANY_ATTEMPTS`) shows `errors.tooManyAttempts` and leaves the form unlocked, also when it answers **Try again**; the id is kept. After an Order the guest cart is cleared and the account cart reloaded; [`OrderPlaced`](src/checkout/OrderPlaced.tsx.md) shows the Tracking Number and, for a new guest Order only, the password, held in component state and dropped on `pagehide` or unmount.

## Ticket 33 Order history flow

`/account` → **My orders** → `/account/orders` → `/account/orders/{id}`; the account Order placed view also links to the list (the placement answer has no Order id). [`OrderHistory`](src/orders/OrderHistory.tsx.md) and [`OrderDetail`](src/orders/OrderDetail.tsx.md) wait for the session restore, send a signed-out visitor to `/sign-in` and are keyed by session generation (the detail also by id). Both read through [`orders.ts`](src/lib/orders.ts.md) with `authenticatedFetch`, so an account `401` takes the usual expiry path. The API decides ownership from the session (another User's, a guest and an unknown Order are one `404`); the client shows one "Order not found" view for a `404` or a malformed id, which sends no request. The list page number lives only in component state: Previous/Next keep the rows mounted, only the latest page answer is shown, and a reload shows page 1. Details render only the stored snapshot; there is no Order action, progress tracker or revision view yet (Tickets 27, 34, 35, 38, 39).

## Ticket 30 guest Order tracking flow

Header **Track order** (every visitor) or My orders' "Track it here" → `/track` → `/track/order`. [`TrackOrder`](src/orders/GuestTracking.tsx.md) checks the Tracking Number and password shape, then posts them through [`guestTracking.ts`](src/lib/guestTracking.ts.md) with a CSRF token; a `204` sets the HttpOnly access cookie and the form pushes `/track/order`. A mismatch clears the password, a `429` shows the wait alert, and other failures show the bounded unavailable copy. [`TrackedOrderView`](src/orders/GuestTracking.tsx.md) reads `GET /api/guest-orders/current` on every arrival and renders Ticket 33's `OrderSnapshot`; without access (`401`) it shows the form in place and a match reloads the Order there. **Track another order** sends `DELETE` and leaves for `/track` only after the `204`. A lookup or end that answers after the user left the page does not navigate. The guest Order placed view has no tracking link.

## Ticket 34 staff Order review flow

`/staff` → **Orders** (first link, Admin and Moderator) → `/staff/orders` → `/staff/orders/{id}`. [`StaffOrderList`](src/staffOrders/StaffOrderList.tsx.md) keeps the tab and page in state (a reload is Placed page 1) and reads `GET /api/staff/orders?status=…&page=…` (no `status` for All) through [`staffOrders.ts`](src/lib/staffOrders.ts.md). [`StaffOrderDetail`](src/staffOrders/StaffOrderDetail.tsx.md) reads `GET /api/staff/orders/{id}`; while Placed, **Confirm order** opens a native dialog and sends one `POST …/confirm` with `{"version": n}` from the shown Order. Success shows the returned Confirmed Order. A `409 STALE_UPDATE` and an uncertain failure (no or invalid answer, `5xx`) close the dialog and reload once; after an uncertain failure, a Confirmed reload whose last Confirmed actor is the signed-in username means the confirm went through, any other Confirmed reload is stale, and a Placed reload keeps the failure with **Try again**, which only reloads. Nothing retries the confirm. Projections accept no customer profile fields, and nothing is logged.

## Ticket 37 manual review flow

`/staff/orders` → **Review** tab (`?review=PENDING`, oldest first) → `/staff/orders/{id}`. While the review is pending and the Order is Placed or Confirmed, [`StaffOrderDetail`](src/staffOrders/StaffOrderDetail.tsx.md) shows the [`ManualReviewSection`](src/staffOrders/ManualReviewSection.tsx.md) card; **Approve** is primary only when Confirm order is absent. Approve and **Reject order** each open a native dialog; reject requires a reason checked in the browser with the server's rules ([`noteProblem`](src/lib/noteText.ts.md): 1–500 UTF-16 units after Java `strip()`, no control character except line feed). One `POST …/approve` `{version}` or `…/reject` `{version, reason}` is sent with the shown version. Success shows the returned Order (a rejection is Cancelled with no further action); `409` reloads with the stale notice; an uncertain failure reloads once and reports went-through (the latest decision is the signed-in user's, of the attempted kind), still pending (failure with **Try again**, reload only) or stale. Nothing retries a decision. **History** merges decisions and status changes by time, the decision first on a tie, and shows the rejection reason as written. Customer views ([`OrderHistory`](src/orders/OrderHistory.tsx.md), [`OrderDetail`](src/orders/OrderDetail.tsx.md), [`GuestTracking`](src/orders/GuestTracking.tsx.md)) show a rejected Order only as Cancelled.

## Ticket 40 dispatch and delivery area

Staff: `/staff/orders` → **Ready** tab (`?status=READY_FOR_DELIVERY`) or `/staff/orders/{id}`. On a Confirmed Order [`StaffOrderDetail`](src/staffOrders/StaffOrderDetail.tsx.md) shows **Mark ready for delivery** ([`DispatchSection`](src/staffOrders/DispatchSection.tsx.md)) as its one primary action; the dialog reads `GET /api/staff/delivery-people` and requires a **Delivery person** before one `POST …/ready` with `{version, deliveryPersonId}`. The **Delivery person** card (after the products) shows the assignee or "Not assigned"; while Ready it offers **Change delivery person** (`POST …/assignment`, same body, no unassign) and warns when the assignee can no longer deliver. Success is told in the polite status region with focus on the heading; `409` reloads with the stale notice; an uncertain failure reloads once and reports went-through (this user's Ready entry or last assignment), unchanged (failure, **Try again** reloads) or stale. Nothing retries. A pending review still shows the Manual review card on a Ready Order; History adds the Ready, changed and Out lines.

Delivery: [`AccountSummary`](src/account/AccountSummary.tsx.md) links **My deliveries** for a `DELIVERY_PERSON` → `/delivery` (`(delivery)` group, [`DeliveryHeader`](src/shell/DeliveryHeader.tsx.md)). [`sessionRedirect('delivery')`](src/auth/sessionRedirect.ts.md) keeps DeliveryPerson and higher, sends a Customer to `/account`. [`DeliveryOrderList`](src/delivery/DeliveryOrderList.tsx.md) reads `GET /api/delivery/orders?status=…&page=…` through [`deliveryOrders.ts`](src/lib/deliveryOrders.ts.md) (projection of exactly the D14 keys: no prices, no review detail). **Picked up** confirms in a dialog and sends one `POST …/pickup` with `{version}`; after every outcome the Ready page is read again, focus moves to the heading and the polite region tells the state-first result (a lost or refused pickup is judged by the reloaded Ready list and, if gone, a bounded scan of On the way pages).

## Ticket 44 guest Order lookup flow

`/staff` → **Guest orders** (after Orders, Admin and Moderator) → `/staff/guest-orders` → `/staff/orders/{id}`. [`GuestOrderList`](src/staffOrders/GuestOrderList.tsx.md) keeps the applied filters and page in state only (a reload is the full list; no mobile reaches the URL). **Filter** normalizes the checkout mobile ([`normalizeGuestMobile`](src/lib/staffGuestOrders.ts.md)) and Tracking Number ([`normalizeTrackingNumber`](src/lib/guestTracking.ts.md)); an invalid value shows an inline error, focuses the field and sends nothing. Otherwise [`searchGuestOrders`](src/lib/staffGuestOrders.ts.md) sends `POST /api/staff/guest-orders/search` with `{mobile?, trackingNumber?, page}`; Filter and Clear return to page 1 and the pager repeats the last applied filters. Only the last request's answer is shown; the projection accepts no credential, binding or account field. Each Tracking Number links to the Ticket 34 detail. Account Orders are never listed; Verify and regenerate belongs to Ticket 45.

## Ticket 45 guest password regeneration flow

`/staff/orders/{id}` of a **guest** Order (the detail has `guestAccess`; an account Order shows no section) → **Guest password** card ([`GuestPasswordSection`](src/staffOrders/GuestPasswordSection.tsx.md)) → **Regenerate password** opens a native dialog. Staff choose how they verified the caller, write the reason and choose **Verified** or **Not verified · record only**; an incomplete form shows inline errors and sends nothing. [`regenerateGuestPassword`](src/lib/staffOrders.ts.md) sends one `POST /api/staff/orders/{id}/guest-password` with `{commandId, credentialVersion, methods, outcome, note}`; the command id is fixed for the dialog opening and the version is the one shown. A fresh verified answer shows the password once with **Copy**; a not-verified answer and a replay show a notice and no password. `409` (stale) closes the dialog and reloads with a warning; an uncertain failure keeps the dialog and the retry resends the same command id, so the server replays instead of regenerating twice; while a command is in flight nothing can close or resubmit. The password lives only in the dialog's state, and [`StaffOrderDetail`](src/staffOrders/StaffOrderDetail.tsx.md) reloads only after the dialog has closed, so a reload never discards a shown password. Nothing is logged and no secret reaches a URL or storage.

## Ticket 32 guest password email flow

Admin: `/staff` → **Store settings** (Admin only) → `/admin/settings` ([`StoreSettings`](src/admin/StoreSettings.tsx.md)) reads and saves the one option through [`storeSettings.ts`](src/lib/storeSettings.ts.md) (`GET`/`PUT /api/admin/settings/guest-password-email`, Bearer); Save is enabled only while the checkbox differs from the saved value. Guest: [`CheckoutView`](src/checkout/CheckoutView.tsx.md) in guest mode reads `GET /api/checkout/options` once; only an answer of `passwordEmail: true` shows **Email (optional)** after City (a failed read hides it; an account checkout never reads it). A valid trimmed email goes into the guest placement body as `email`. The guest `201` carries `passwordEmail` beside `guestPassword` ([`projectPlacedOrder`](src/lib/checkout.ts.md)); when true, [`OrderPlaced`](src/checkout/OrderPlaced.tsx.md) shows **Email it to me** under the password while it is on screen. A press reads the CSRF token through the shared `guestCsrfToken` and sends `POST /api/checkout/guest-orders/password-email` with exactly `{commandId, trackingNumber, password}` and the binding cookie; the destination is only the Order's stored checkout email. The outcome replaces the button with one alert: sent; failed or unknown with **Try again** under a new id; a lost answer with **Try again** under the same id (replayed by the API); any refusal ends the offer. The password lives only in component state and the request body.

## Ticket 41 delivery outcomes area

Delivery person: [`DeliveryOrderList`](src/delivery/DeliveryOrderList.tsx.md) opens on **To deliver** (Out for delivery). **Delivered** confirms and sends one `POST …/delivered` `{version}`; **Couldn't deliver** opens the shared [`FailedAttemptDialog`](src/shell/FailedAttemptDialog.tsx.md), checks the note with [`noteProblem`](src/lib/noteText.ts.md) and sends one `POST …/failed` `{version, note}`. After every outcome the list is read again; a lost or refused command is judged by that list and a bounded scan, never retried. A retried Order shows a **Retry** chip and the previous attempt's note.

Staff: a Failed delivery Order shows **Arrange retry** (`POST …/retry` `{version, deliveryPersonId}`) and **Record return** (`POST …/returned` `{version}`) in [`DispatchSection`](src/staffOrders/DispatchSection.tsx.md); an Out for delivery Order whose assignee can no longer deliver shows **Record failed attempt** (`POST …/failed`). Lost answers are judged by the reloaded History (last entry, target status, this user). The queue gains a **Failed delivery** tab and History shows notes. Customer views show the progress tracker ([`OrderProgress`](src/orders/OrderProgress.tsx.md)).

## Ticket 42 cash collection area

The staff detail's `payment` carries the COD figures and collections (C4); [`CollectionSection`](src/staffOrders/CollectionSection.tsx.md) adds the header **Record cash collected** (amount, Dhaka time and a note required when the amount differs), the Payment disclosure with its state chip, figures, active entry and **Earlier records**, and **Void collection**. Commands (`recordCollection`, `voidCollection` in [`staffOrders.ts`](src/lib/staffOrders.ts.md)) are never retried; a lost answer is judged by the reloaded collections (C9), and a failure other than `409` or `404` keeps the dialog. The queue gains **Cash to record** (`?collection=DUE`). Time inputs use the Asia/Dhaka helpers in [`dateTime.ts`](src/lib/dateTime.ts.md).

## Ticket 43 cancellation after dispatch area

Staff: while an Order is Out for delivery or Failed delivery with no request, the detail header offers **Record cancellation request** ([`CancellationRequestAction`](src/staffOrders/CancellationRequestAction.tsx.md)): `POST …/cancellation-request` `{version, reason, note}`. The request changes no status or money. Once it exists the card shows who asked, the note and the coordination notes (`POST …/cancellation-request/notes` `{version, note}`, up to 20, while open), then the real outcome once the Order is Delivered or Returned; an Out Order with a request offers **Record return** ([`RecordReturnAction`](src/staffOrders/DispatchSection.tsx.md)). Lost answers are judged by the reloaded request. The queue row shows **Cancel requested** ([`StaffOrderList`](src/staffOrders/StaffOrderList.tsx.md)). Delivery person: the Out card shows the warning chip and alert, with **Delivered** secondary, from `cancellationRequested` ([`deliveryOrders.ts`](src/lib/deliveryOrders.ts.md)). Customer and guest: the `REQUESTED` cancellation option shows one information alert in place of the support line ([`CancelOrder`](src/orders/CancelOrder.tsx.md)).

## Ticket 35 refund flow

A collected COD Order can be asked for a refund by its customer or guest, and staff approve or reject it without sending money (Ticket 36 records the sending).

- **Customer and guest.** `lib/orders.ts` and `lib/guestTracking.ts` project the Order's new `payment` (`paid`, `canRequestRefund`, `refund`) with the A6 consistency rules and expose `requestRefund` and `requestTrackedRefund`. `OrderDetail` and `GuestTracking` render the Paid row and one generic `orders/RefundPanel` through a gateway (`submit`, `reload`), so the account (Bearer) and guest (cookie plus CSRF) sides share one dialog. A `200` that carries a different request than the text sent is reported as stale (A9).
- **Staff.** `lib/staffOrders.ts` widens `StaffPayment` with the refund totals, `minApproval`, `ownOrder` and the request list (A7, checked in minor units), adds the `REFUNDS` queue filter (`?refund=PENDING`), `refundAmountProblem` and `reviewRefund`. `staffOrders/RefundSection` sits in the payment slot of `StaffOrderDetail` beside `CollectionSection`; its review dialog settles lost answers by rereading (A9), and `CollectionSection` hides **Void collection** while a refund is approved or completed.
- **Messages.** `customerMessages` knows the three refund event types; the Refunds tab, section and dialog copy live in `messages/en.json`.
- **Tests.** `refundContract.json` holds the A2 to A7 examples, whose payments the `Contract examples` tests of `staffOrders.test.ts` and `orders.test.ts` read; `RefundPanel.test.tsx` and `RefundSection.test.tsx` cover the two components; earlier tickets' fixtures and support files gained the new `payment`.

## Ticket 46 account closure flow

A Customer requests closure from `/account/closure` ([route](src/app/(store)/account/closure/page.tsx.md), [`AccountClosure`](src/account/AccountClosure.tsx.md)); the **Close account** link on `/account` ([`AccountSummary`](src/account/AccountSummary.tsx.md)) is shown to Customers only. [`src/lib/accountClosure.ts`](src/lib/accountClosure.ts.md) reads `GET /api/user/me/closure` (state, request time, open items) and sends `POST` with the current password. A closing account shows only the warning with the open-item count and **View them**; the account cart store reloads after a request so the cart is read-only at once. The profile, address book, cart and checkout pages keep their existing `ACCOUNT_CLOSING` read-only behaviour; no component was changed for them. Not built: withdrawing a request, the design's account sidebar and the deletion bullet (Ticket 47).
## Ticket 50 dated reports area

`/staff` → **Reports** (after Guest orders, Admin and Moderator) → `/staff/reports`. The `src/reports/` feature holds [`ReportsView`](src/reports/ReportsView.tsx.md), which reads `GET /api/staff/reports/summary` through [`reports.ts`](src/lib/reports.ts.md). The server resolves presets and dates in Asia/Dhaka; the view holds only the chosen period and the last successful answer, reads again every 240 s while visible, sends nothing while hidden and never presents a failed read as fresh.

## Ticket 48 work-queue dashboard area

`/staff` → **Dashboard** (first link, Admin and Moderator) → `/staff/dashboard`. The `src/dashboard/` feature holds [`DashboardView`](src/dashboard/DashboardView.tsx.md), which reads `GET /api/staff/work-queues` through [`workQueues.ts`](src/lib/workQueues.ts.md): ten current queue counts with ages, a Waiting time table and a Delivery load disclosure, read again every 30 s while visible and never while hidden. Tiles and Waiting time rows link to `/staff/orders?tab=…`, which [`StaffOrderList`](src/staffOrders/StaffOrderList.tsx.md) reads once as its first tab.

## Ticket 49 Most Sold

Two reads of one nightly ranking (the backend job recalculates it at 03:00 Asia/Dhaka and bumps the catalog version). **Homepage:** `/` renders [`HomeMostSold`](src/storefront/HomeMostSold.tsx.md) after `HomeOffers`; it is a server component that calls `mostSoldProductsOrNull()` (the fifth cached public read, `GET /api/most-sold-products`, up to ten cards in rank order) and renders `section#most-sold` with the shared `ProductCard` plus a `rank` badge, or nothing when the ranking is empty or the read fails, so Categories and Offers stay and no substitute row appears. **Staff:** `/staff/reports` renders [`MostSoldCard`](src/reports/MostSoldCard.tsx.md) inside `ReportsView`; it reads `GET /api/staff/most-sold` through [`mostSold.ts`](src/lib/mostSold.ts.md) once when the page opens and by its own Retry, outside the 240 s Reports refresh and the 30 s dashboard read. Its alerts are in the card and take no focus. Both reads show the same Products in the same order; only the staff body carries units and the freshness line.
