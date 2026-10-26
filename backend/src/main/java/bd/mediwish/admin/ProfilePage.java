package bd.mediwish.admin;

import java.util.List;

/** One bounded, byte-ordered search page. */
public record ProfilePage(List<ProfileSummary> items, int page, int size, long totalItems) {}
