package bd.mediwish.web;

/** Every API error code with its HTTP status and its messages.properties key, {@code error.<CODE>}. */
enum ApiError {
    INVALID_REQUEST(400),
    AUTHENTICATION_FAILED(401),
    AUTHENTICATION_REQUIRED(401),
    ACCESS_DENIED(403),
    NOT_FOUND(404),
    METHOD_NOT_ALLOWED(405),
    DUPLICATE_USER(409),
    ACCOUNT_CLOSING(409),
    STALE_UPDATE(409),
    PRICE_REQUIRED(409),
    CATEGORY_NAME_TAKEN(409),
    ID_CONFLICT(409),
    DISCOUNT_ENDED(409),
    DISCOUNT_EXCEEDS_PRICE(409),
    ROLE_CHANGE_REFUSED(409),
    ADDRESS_BOOK_FULL(409),
    ADDRESS_CHANGE_LIMIT_REACHED(409),
    CART_FULL(409),
    CHECKOUT_CHANGED(409),
    PLACEMENT_CONFLICT(409),
    PAYMENT_CONFLICT(409),
    PAYMENT_IN_PROGRESS(409),
    PAYMENT_CHANGED(409),
    RECOVERY_REFUSED(409),
    PASSWORD_EMAIL_UNAVAILABLE(409),
    TOO_MANY_ATTEMPTS(429),
    IMAGE_INVALID(400),
    IMAGE_LIMIT_REACHED(409),
    IMPORT_FILE_INVALID(400),
    IMPORT_COLUMNS_INVALID(400),
    IMPORT_TOO_MANY_ROWS(400),
    IMPORT_ALREADY_APPLIED(409),
    STORAGE_UNAVAILABLE(503),
    PAYMENT_UNAVAILABLE(503),
    INTERNAL_ERROR(500),
    CURRENT_PASSWORD_INVALID(400),
    RECOVERY_CODE_INVALID(400);

    final int status;
    final String messageKey;

    ApiError(int status) {
        this.status = status;
        this.messageKey = "error." + name();
    }

    /** Classifies a framework error status; any other 4xx is an invalid request. */
    static ApiError forStatus(int status) {
        return switch (status) {
            case 401 -> AUTHENTICATION_REQUIRED;
            case 403 -> ACCESS_DENIED;
            case 404 -> NOT_FOUND;
            case 405 -> METHOD_NOT_ALLOWED;
            case 429 -> TOO_MANY_ATTEMPTS;
            default -> status < 500 ? INVALID_REQUEST : INTERNAL_ERROR;
        };
    }
}
