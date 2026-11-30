# AdminProfileRules.java

Pure rules for the Admin profile read contract. searchRequest accepts only an object with at most one username/mobile/email filter plus bounded integral page/size. Raw control and line-separator characters are refused before trimming; username and email are lower-cased, username wildcard metacharacters escaped for the query, and mobile matches the existing eleven-digit format. Invalid input throws the bounded InvalidRequestException.

VISIBLE_STATES explicitly allows ACTIVE and CLOSURE_REQUESTED. overflows detects offsets beyond JPA integer range. detail copies only permitted profile/address fields, preserving address order, without credentials or owner address versions. AdminProfileRulesTest pins body validation and exact serialization boundaries.
