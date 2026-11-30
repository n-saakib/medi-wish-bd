# `TooManyAttemptsException.java`

Source: [`src/main/java/bd/mediwish/auth/TooManyAttemptsException.java`](../../../../../../../src/main/java/bd/mediwish/auth/TooManyAttemptsException.java)

Public runtime exception: the User has used all wrong current-password attempts of the open window. `CurrentPasswordConfirmation` throws it before checking the password; `ApiExceptionHandler` maps it to `429 TOO_MANY_ATTEMPTS`.
