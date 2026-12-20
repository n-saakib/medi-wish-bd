# `messages/bn.json`

Source: [source](<../../messages/bn.json>).

## Purpose

The Bangla catalog served when the request locale is `bn` (the default). [`src/i18n/request.ts`](../src/i18n/request.ts.md) imports it.

## Status (Ticket 65 T2)

A **scaffold**: a copy of [`en.json`](en.json.md) with the same keys and order, so the locale plumbing compiles and runs. Only the `language` namespace is final (`বাংলা` and `English`, each in its own script). The translation of every other key belongs to Ticket 65 T3, which replaces this file; until then Bangla pages show English text, and no test reads Bangla copy from it. A missing key shows its key path and is never filled in from English.

## Verification

`tests/i18nRequest.test.ts` checks that the file is served for `bn` and holds the frozen `language` keys; catalog parity is first proven in T3.
