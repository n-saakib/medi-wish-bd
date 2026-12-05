package bd.mediwish.auth;

/** The one uniform completion failure: unknown username, non-Customer, no live code, expired, voided or wrong code. */
public class RecoveryCodeInvalidException extends RuntimeException {}
