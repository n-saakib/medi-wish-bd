package bd.mediwish.catalog;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

import static bd.mediwish.catalog.MostSoldTestApi.W_END;
import static bd.mediwish.catalog.MostSoldTestApi.W_START;
import static bd.mediwish.catalog.MostSoldTestApi.item;

/**
 * Ticket 49 Seed M (e2e plan section 4.1): the mixed-lifecycle fixture every Most Sold class that needs a realistic
 * ranking builds once in its own schema. Every Order is driven through the real commands and then placed at its own
 * instant between {@code W_END - 20 d} and {@code W_END - 2 d}, except the two Orders of PG. The stored units are added
 * by hand below (no copy of the production query): PA 8, PB 7, PH 5, PI 5, PE 4, PL 4, PD 3, PK 3, PG 2, PC 1, PF 20,
 * and PJ none. Collection and Refund amounts differ from every card price (prices end in {@code .00}, payable totals in
 * {@code .25} or {@code .75}, the Refunds in {@code .50}) and from the 17.25 delivery fee.
 */
final class MostSoldSeed {
    final String pa;
    final String pb;
    final String ph;
    final String pi;
    final String pe;
    final String pl;
    final String pd;
    final String pk;
    final String pg;
    final String pc;
    final String pf;
    final String pj;
    /** Units the run stores at {@code T0}, added by hand. */
    final MostSoldTestApi.Tally stored = new MostSoldTestApi.Tally();
    /** What both reads list: the stored set without the inactive PF. */
    final MostSoldTestApi.Tally listed = new MostSoldTestApi.Tally();
    /** Order ids, Tracking Numbers and User ids of every Seed M Order, for the privacy scan. */
    final List<String> identifiers = new ArrayList<>();
    /** The Orders of the Customer whose account closure was requested (Ticket 46). */
    ManualReviewTestApi.Placed closingOrder;

    private MostSoldSeed(MostSoldTestApi m) throws Exception {
        pa = m.plain("Strip of 10", "31.00");
        pb = m.plain("Bottle 100 ml", "47.00");
        ph = m.plain("Pack of 20", "53.00");
        pi = m.plain("Strip of 10", "59.00");
        pe = m.plain("Bottle 100 ml", "61.00");
        pl = m.plain("Pack of 20", "67.00");
        pd = m.flaggedProduct("Strip of 10", "71.00");
        pk = m.plain("Bottle 100 ml", "73.00");
        pg = m.plain("Pack of 20", "79.00");
        pc = m.plain("Strip of 10", "83.00");
        pf = m.plain("Bottle 100 ml", "89.00");
        pj = m.plain("Pack of 20", "97.00");
        // plan 11e: the cards carry price and image; two Products have an image, the others none (image null)
        m.image(pa);
        m.image(pb);
    }

    /** The k-th distinct placement instant, in the open range between {@code W_END - 20 d} and {@code W_END - 2 d}. */
    static Instant placed(int k) {
        var at = W_END.minus(Duration.ofDays(20)).plus(Duration.ofHours(10L * k + 1));
        if (!at.isBefore(W_END.minus(Duration.ofDays(2)))) throw new IllegalArgumentException("Seed M placement out of range");
        return at;
    }

    static MostSoldSeed build(MostSoldTestApi m, ReportTestApi.Stack stack) throws Exception {
        var seed = new MostSoldSeed(m);
        var customer = stack.notifications().customer(false).actor();
        var closure = new AccountClosureTestApi(stack.checkout());
        var closing = closure.customer();
        int k = 0;
        // PA: A1 5; A2 2 with a full Refund; M1 PA 1 beside PJ 2 revised to 0
        seed.track(m.paid(customer, placed(k++), item(seed.pa, 5)));
        var a2 = seed.track(m.paid(customer, placed(k), item(seed.pa, 2)));
        m.refund(a2, stack.collections().payable(a2.id()).toPlainString(), ReportTestApi.dhakaDate(placed(k++).plus(Duration.ofHours(2))));
        seed.track(m.revisedPaid(customer, placed(k++), item(seed.pj, 2), 0, item(seed.pa, 1)));
        seed.stored.add(seed.pa, 5).add(seed.pa, 2).add(seed.pa, 1);
        // PB: B1 3 revised to 2 and the removed pack refunded; B2 4 with a partial Refund; B3 1 with a pending request
        var b1 = seed.track(m.revisedPaid(customer, placed(k), item(seed.pb, 3), 2));
        m.refund(b1, "23.50", ReportTestApi.dhakaDate(placed(k++).plus(Duration.ofHours(2))));
        var b2 = seed.track(m.paid(customer, placed(k), item(seed.pb, 4)));
        m.refund(b2, "19.50", ReportTestApi.dhakaDate(placed(k++).plus(Duration.ofHours(2))));
        var b3 = seed.track(m.paid(customer, placed(k++), item(seed.pb, 1)));
        stack.refunds().pending(b3, stack.moderator());
        seed.stored.add(seed.pb, 2).add(seed.pb, 4).add(seed.pb, 1);
        // PH, PI: a tie of 5
        seed.track(m.paid(customer, placed(k++), item(seed.ph, 5)));
        seed.track(m.paid(customer, placed(k++), item(seed.pi, 5)));
        seed.stored.add(seed.ph, 5).add(seed.pi, 5);
        // PE: E1 6 collected then voided (unpaid); E2 4 voided and recorded again
        var e1 = seed.track(m.paid(customer, placed(k++), item(seed.pe, 6)));
        m.voidCollection(e1);
        var e2 = seed.track(m.paid(customer, placed(k), item(seed.pe, 4)));
        m.voidCollection(e2);
        m.collect(e2, placed(k++).plus(Duration.ofHours(3)));
        seed.stored.add(seed.pe, 4);
        // PL: L1 4 by a Customer whose account closure is requested. The pending Refund request keeps L1 open: with
        // nothing open the request would complete the closure at once (CLOSED, Ticket 47)
        seed.closingOrder = seed.track(m.paid(closing.actor(), placed(k++), item(seed.pl, 4)));
        stack.refunds().pending(seed.closingOrder, stack.moderator());
        closure.requested(closing);
        seed.stored.add(seed.pl, 4);
        // PD (flagged): seven Orders of 8 and 3 that count 0, then D6 3 that counts
        seed.track(m.cancelled(customer, placed(k++), item(seed.pd, 8)));
        seed.track(m.reviewRejected(customer, placed(k++), item(seed.pd, 8)));
        seed.track(m.returnedAt(customer, placed(k++), true, item(seed.pd, 8)));
        seed.track(m.returnedAt(customer, placed(k++), false, item(seed.pd, 8)));
        seed.track(m.failedAt(customer, placed(k++), item(seed.pd, 8)));
        seed.track(m.outWithRequestAt(customer, placed(k++), item(seed.pd, 8)));
        seed.track(m.paid(customer, placed(k++), item(seed.pd, 3)));
        seed.stored.add(seed.pd, 3);
        // PK: a guest Order of 3
        seed.track(m.paid(null, placed(k++), item(seed.pk, 3)));
        seed.stored.add(seed.pk, 3);
        // PG: G1 placed before the window but Delivered inside it (out); G2 placed in the window, Delivered after W_end (in)
        seed.track(m.paid(customer, W_START.minus(Duration.ofHours(1)), W_START.plus(Duration.ofDays(1)),
                W_START.plus(Duration.ofDays(1)).plus(Duration.ofHours(1)), item(seed.pg, 10)));
        seed.track(m.paid(customer, W_START.plus(Duration.ofHours(1)), MostSoldTestApi.T0.minus(Duration.ofHours(1)),
                MostSoldTestApi.T0.minus(Duration.ofMinutes(30)), item(seed.pg, 2)));
        seed.stored.add(seed.pg, 2);
        // PC: C1 9 Delivered but unpaid; C2 1 paid
        seed.track(m.unpaid(customer, placed(k++), item(seed.pc, 9)));
        seed.track(m.paid(customer, placed(k++), item(seed.pc, 1)));
        seed.stored.add(seed.pc, 1);
        // PF: 20 paid, then the Product is deactivated: stored, absent from both reads
        seed.track(m.paid(customer, placed(k++), item(seed.pf, 20)));
        m.deactivate(seed.pf);
        seed.stored.add(seed.pf, 20);
        for (var entry : seed.stored.ranked()) {
            if (!entry.getKey().equals(seed.pf)) seed.listed.add(entry.getKey(), entry.getValue());
        }
        return seed;
    }

    private ManualReviewTestApi.Placed track(ManualReviewTestApi.Placed order) {
        identifiers.add(order.id());
        identifiers.add(order.tracking());
        if (order.customer() != null) identifiers.add(order.customer().userId().toString());
        return order;
    }

    /** The ten Product ids both reads list, in rank order. */
    List<String> expectedList() { return listed.top(MostSoldTestApi.SIZE); }

    /** The Products of the ten expected places with their units, in rank order. */
    List<Long> expectedUnits() {
        return listed.ranked().stream().limit(MostSoldTestApi.SIZE).map(java.util.Map.Entry::getValue).toList();
    }
}
