package bd.mediwish.cart;

import bd.mediwish.catalog.PublicCartRequests.Line;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Random;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.IntStream;

import static bd.mediwish.cart.CartMerge.Held;
import static bd.mediwish.cart.CartMerge.NotMerged;
import static bd.mediwish.cart.CartMerge.Reason.CART_FULL;
import static bd.mediwish.cart.CartMerge.Reason.UNAVAILABLE;
import static org.assertj.core.api.Assertions.assertThat;

/** Ticket 24 U-B1 and U-B4 to U-B11: the pure merge rules of plan section 4.4, without Spring or persistence. */
class CartMergeTest {
    private final UUID a = UUID.randomUUID();
    private final UUID b = UUID.randomUUID();
    private final UUID c = UUID.randomUUID();
    private final UUID d = UUID.randomUUID();
    private final UUID e = UUID.randomUUID();

    // U-B4, U-B5
    @ParameterizedTest(name = "{0} plus {1} holds {2}, capped {3}")
    @CsvSource({"98,5,99,true", "99,1,99,true", "50,49,99,false", "2,3,5,false"})
    void aSumAboveNinetyNineIsCappedAndReportedButExactlyNinetyNineIsNot(int held, int added, int sum, boolean capped) {
        var result = CartMerge.apply(List.of(new Held(a, held)), List.of(new Line(a, added)), Set.of(a));
        assertThat(result.lines()).containsExactly(new Held(a, sum));
        assertThat(result.merged()).containsExactly(a);
        assertThat(result.capped()).isEqualTo(capped ? List.of(a) : List.of());
    }

    // U-B1, U-B6
    @Test
    void accountOrderAndUntouchedLinesStayAndNewLinesFollowInGuestOrder() {
        var account = List.of(new Held(a, 1), new Held(b, 2), new Held(c, 3));
        var result = CartMerge.apply(account, List.of(new Line(d, 4), new Line(b, 1), new Line(e, 2)), Set.of(b, d, e));
        assertThat(result.lines()).containsExactly(new Held(a, 1), new Held(b, 3), new Held(c, 3), new Held(d, 4),
                new Held(e, 2));
        assertThat(result.merged()).containsExactly(d, b, e);
        assertThat(result.capped()).isEmpty();
        assertThat(result.notMerged()).isEmpty();
    }

    // U-B7, U-B8, U-B10: the unlisted line comes first and takes no place.
    @Test
    void newLinesStopAtFiftyButALineAlreadyInTheCartStillSums() {
        var account = held(49);
        UUID first = UUID.randomUUID();
        UUID second = UUID.randomUUID();
        UUID third = UUID.randomUUID();
        UUID existing = account.getFirst().productId();
        var guest = List.of(new Line(a, 1), new Line(first, 1), new Line(second, 1), new Line(existing, 2),
                new Line(third, 1));
        var result = CartMerge.apply(account, guest, Set.of(first, second, third, existing));
        assertThat(result.lines()).hasSize(50);
        assertThat(result.lines().getLast()).isEqualTo(new Held(first, 1));
        assertThat(result.lines().getFirst()).isEqualTo(new Held(existing, 3));
        assertThat(result.merged()).containsExactly(first, existing);
        assertThat(result.notMerged()).containsExactly(new NotMerged(a, UNAVAILABLE), new NotMerged(second, CART_FULL),
                new NotMerged(third, CART_FULL));
    }

    // U-B9
    @Test
    void anUnlistedGuestProductIsNotMergedAndLeavesItsAccountLineAlone() {
        var result = CartMerge.apply(List.of(new Held(a, 4)), List.of(new Line(a, 3), new Line(b, 1)), Set.of());
        assertThat(result.lines()).containsExactly(new Held(a, 4));
        assertThat(result.merged()).isEmpty();
        assertThat(result.notMerged()).containsExactly(new NotMerged(a, UNAVAILABLE), new NotMerged(b, UNAVAILABLE));
    }

    // U-B11
    @Test
    void generatedCartsKeepEveryInvariant() {
        var random = new Random(24);
        var pool = IntStream.range(0, 80).mapToObj(i -> UUID.randomUUID()).toList();
        for (int run = 0; run < 2_000; run++) {
            var shuffled = new ArrayList<>(pool);
            java.util.Collections.shuffle(shuffled, random);
            var account = new ArrayList<Held>();
            for (UUID id : shuffled.subList(0, random.nextInt(51))) account.add(new Held(id, 1 + random.nextInt(99)));
            java.util.Collections.shuffle(shuffled, random);
            var guest = new ArrayList<Line>();
            for (UUID id : shuffled.subList(0, 1 + random.nextInt(50))) guest.add(new Line(id, 1 + random.nextInt(99)));
            var listed = pool.stream().filter(id -> random.nextInt(5) > 0).collect(Collectors.toSet());

            var result = CartMerge.apply(account, guest, listed);

            var guestIds = guest.stream().map(Line::productId).toList();
            var notMerged = result.notMerged().stream().map(NotMerged::productId).toList();
            var both = new ArrayList<>(result.merged());
            both.addAll(notMerged);
            assertThat(both).as("each guest line exactly once").containsExactlyInAnyOrderElementsOf(guestIds);
            assertThat(result.merged()).as("merged in guest order")
                    .containsExactlyElementsOf(guestIds.stream().filter(result.merged()::contains).toList());
            assertThat(result.merged()).containsAll(result.capped());
            assertThat(result.lines()).hasSizeLessThanOrEqualTo(50)
                    .allSatisfy(line -> assertThat(line.quantity()).isBetween(1, 99));
            assertThat(new HashSet<>(ids(result.lines()))).hasSize(result.lines().size());
            assertThat(result.lines().subList(0, account.size()).stream().map(Held::productId).toList())
                    .as("account lines first, in order")
                    .containsExactlyElementsOf(account.stream().map(Held::productId).toList());
            for (var reason : result.notMerged()) {
                assertThat(reason.reason() == UNAVAILABLE).isEqualTo(!listed.contains(reason.productId()));
            }
        }
    }

    private static List<Held> held(int count) {
        return IntStream.range(0, count).mapToObj(i -> new Held(UUID.randomUUID(), 1)).toList();
    }

    private static Set<UUID> ids(List<Held> lines) {
        return lines.stream().map(Held::productId).collect(Collectors.toCollection(java.util.LinkedHashSet::new));
    }
}
