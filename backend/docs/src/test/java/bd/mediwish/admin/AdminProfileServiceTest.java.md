# AdminProfileServiceTest.java

Service-boundary unit checks with repository seams: one view/search event carries actor/correlation and actual returned count; not-found writes nothing; audit failures propagate; overflow uses a small page for the real total and never loads summaries. U1-11 proves missing rows are dropped and remaining IDs retain requested order. Contact filters stay exact and empty results still produce an audit event. MDC is cleared after every case. Missing view-audit behavior was observed red before implementation.
