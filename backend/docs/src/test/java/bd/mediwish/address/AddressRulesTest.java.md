# address/AddressRulesTest.java

Covers normalized optional/required fields, control and length refusal, mobile format, cap, preserved successor order, every accepted Dhaka boundary, independent configuration and clamped allowance.

## Ticket 65 (Bangla default)

Ticket 65 U-B8 (inverted case 1): an 11-digit Bengali-digit mobile is now accepted and returned in Latin digits (`০১৭০০০০০০০০` gives `01700000000`; surrounding spaces are trimmed); 10 or 12 Bengali digits, a Bengali letter among the digits, `ſ` and Arabic-Indic digits are still refused; an address line keeps its Bengali digits as typed. Red until Ticket 65 T4 (the production mapping) lands; the unchanged refusals pass today.
