# Money

Exact positive BDT value used by catalog pricing rules. `parse` accepts one to seven ASCII whole digits and at most two fractional digits; rejects whitespace, signs, exponent notation, zero and extra scale before PostgreSQL can round. It creates BigDecimal from the string and fixes scale to two with UNNECESSARY rounding. `value` supplies exact persistence data, `compareTo` compares decimal amounts and `toString` emits two decimal places. Values range from 0.01 through 9,999,999.99; no floating-point conversion is used.

Ticket 65: `parse` maps Bengali digits to Latin first ([`BengaliDigits`](../user/BengaliDigits.java.md)), so `১০৪০.৫০` equals `1040.50` for Product prices, FLAT Discount values and catalog-import money cells. The format rules (1 to 7 whole digits, at most 2 decimals, positive) are unchanged: `১.০০৫` is still refused like `1.005`. Other scripts' digits stay refused.
