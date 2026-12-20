# MoneyTest

Tests the public Money parse/display/comparison seam with accepted contract literals. Positive cases include smallest/largest amounts and padded whole digits; invalid cases include absent/blank input, zero, signs, scientific notation, separators, extra precision/scale and non-ASCII digits. Display and comparison assertions use independent expected amounts. The red gate failed on missing Money/InvalidMoneyException before implementation; the green gate is recorded in Ticket 14 evidence.

## Ticket 65 (Bangla default)

Ticket 65 U-B8 (inverted case 4): `Money.parse` accepts Bengali-digit amounts (`১.০০`, `১০৪০.৫০`, `৯৯৯৯৯৯৯.৯৯`, mixed with Latin) and stores them in Latin digits (`1040.50`); the existing bounds still refuse a zero, three decimals, a thousands separator, eight integer digits, a trailing space, a Bengali letter, `ſ` and Arabic-Indic digits. Red until Ticket 65 T4 (the production mapping) lands; the unchanged refusals pass today.
