# `ApplicationUpgradeMigrationIT.java`

Source: [`src/test/java/bd/mediwish/catalog/ApplicationUpgradeMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ApplicationUpgradeMigrationIT.java)

## Purpose

Upgrades that only a running application finishes: each test writes rows on an older schema (or breaks one on the installed schema), starts the application on it and checks what it then does with them. Tags: `integration`, `migration`; the environment claim is also `recovery`.

- **Legacy notification intents (before 026):** rows are kept, each legacy Order event is delivered once, and an event type this build does not know stays queued without a delivery.
- **Environment identity (before 054):** the first start claims the schema and keeps every row; a start of the other environment is refused before it changes anything; a direct migration leaves the claim.
- **Most Sold (before 049):** the start applies 049 and the first run counts the historical paid Delivered Orders by hand-counted units.
- **Account closure (before 047):** the first sweep completes the accounts without open work, keeps their Orders, leaves the others untouched and is a no-op on a second pass.
- **Image order (installed schema):** a statement-time `uk_product_images_order` failure reaches the code with that constraint name, and the Product can still be edited.

## Running it alone

```powershell
.\mvnw.cmd -o test-compile failsafe:integration-test@default failsafe:verify@default "-Dit.test=ApplicationUpgradeMigrationIT"
```

## Verification

Ticket 68 (2026-12-23): 5/5 passed on cluster 55433. Also carries the application cases of the former order notification, environment identity, Most Sold, account closure completion and product image migration tests.
