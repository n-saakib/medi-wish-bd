package bd.mediwish.admin;

/** The one normalized filter selected for a profile search. */
public record ProfileFilter(AdminProfileAccess.FilterKind kind, String value) {}
