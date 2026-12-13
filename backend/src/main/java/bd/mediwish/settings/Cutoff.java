package bd.mediwish.settings;

/**
 * Ticket 38 self-service cancellation cutoff (plan D1): the Order status whose entry closes self-service, in progress
 * order. Only these three pre-dispatch values exist (mirrors {@code ck_store_settings_cancellation_cutoff}), so no value
 * lets a customer cancel after dispatch. The default is {@link #READY_FOR_DELIVERY}.
 */
public enum Cutoff {
    CONFIRMED,
    READY_FOR_DELIVERY,
    OUT_FOR_DELIVERY
}
