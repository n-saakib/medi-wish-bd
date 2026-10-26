# ProfileFilter.java

One normalized search filter: the bounded audit-safe FilterKind enum and the transient value. The text is used only to bind database queries; audit rows retain the kind, never the value. A null ProfileFilter means no filter.
