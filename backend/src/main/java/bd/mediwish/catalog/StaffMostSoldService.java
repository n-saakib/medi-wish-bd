package bd.mediwish.catalog;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Ticket 49 D8: the staff view of the stored ranking, the same listed top-N as the public read plus units and the run
 * record. Exactly two statements in one repeatable-read snapshot, so the figures and the ranking belong to one run.
 */
@Service
class StaffMostSoldService {
    private final MostSoldRanking ranking;

    StaffMostSoldService(MostSoldRanking ranking) {
        this.ranking = ranking;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    MostSoldViews.Staff read() {
        MostSoldRanking.Run run = ranking.run();
        var items = ranking.top().stream()
                .map(row -> new MostSoldViews.Item(row.productId(), row.name(), row.saleUnit(), row.units())).toList();
        if (run.calculatedAt() == null) return new MostSoldViews.Staff(null, null, null, items);
        // Both bounds are Dhaka midnights: the window ends before the end instant's date.
        return new MostSoldViews.Staff(run.calculatedAt(), run.windowStart().atZone(DiscountCalendar.ZONE).toLocalDate(),
                run.windowEnd().atZone(DiscountCalendar.ZONE).toLocalDate().minusDays(1), items);
    }
}
