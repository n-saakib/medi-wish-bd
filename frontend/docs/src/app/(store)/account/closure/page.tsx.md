# `src/app/(store)/account/closure/page.tsx`

Source: [`src/app/(store)/account/closure/page.tsx`](../../../../../../../src/app/(store)/account/closure/page.tsx)

This server route maps `/account/closure` to the client [`AccountClosure`](../../../../../account/AccountClosure.tsx.md) inside the shared store layout. The component enforces the browser session guard and reads the closure progress. `generateMetadata` uses the translated `closure.title` ("Close account"). The page adds no server-side personal-data fetch or URL parameter.
