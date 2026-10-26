package bd.mediwish.admin;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.util.UUID;

/** Saved-address fields an Admin may read; owner mutation versions are excluded. */
public record ProfileAddress(UUID id, String label, String recipientName, String mobile, String addressLine,
                             String city, @JsonProperty("isDefault") boolean isDefault) {}
