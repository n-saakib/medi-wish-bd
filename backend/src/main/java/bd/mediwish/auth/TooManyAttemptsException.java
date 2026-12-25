package bd.mediwish.auth;

/**
 * Too many attempts in the configured window: wrong current passwords, guest Order lookups (Ticket 30), sign-in,
 * registration and recovery (Ticket 77), or guest placements (Ticket 78).
 */
public class TooManyAttemptsException extends RuntimeException {}
