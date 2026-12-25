package bd.mediwish.auth;

/**
 * Too many attempts in the configured window: wrong current passwords, guest Order lookups (Ticket 30), or sign-in,
 * registration and recovery (Ticket 77).
 */
public class TooManyAttemptsException extends RuntimeException {}
