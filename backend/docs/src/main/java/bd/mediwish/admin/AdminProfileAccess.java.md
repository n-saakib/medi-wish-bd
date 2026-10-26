# AdminProfileAccess.java

Append-only access metadata mapped to admin_profile_access_events. Factories create either PROFILE_VIEW with PROFILE,ADDRESSES and subject ID, or PROFILE_SEARCH with SUMMARY, optional filter kind and returned item count. Both retain actor ID, time and request correlation, never profile values or search text.

Columns cannot be updated through this entity and there are no mutators. Nullable User foreign keys use ON DELETE SET NULL so deletion does not erase audit evidence. Kind/filter enums are stored as strings. Assigned UUID persistence uses the existing audit precedent of merge SELECT followed by INSERT. Retention/purge remains a Ticket 47 decision.
