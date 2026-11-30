# `ProfileView.java`

Source: [`ProfileView.java`](../../../../../../../src/main/java/bd/mediwish/user/ProfileView.java)

Owner-only response projection with exactly `username`, `fullName`, `mobile`, `email`, `dateOfBirth`, `accountState` and `version`. `from(User)` builds mutation responses; a repository constructor projection builds the read response in one query without loading the eager role collection. No password, role or session data reaches the client.
