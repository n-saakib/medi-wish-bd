package bd.mediwish.catalog;

import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import bd.mediwish.user.UserProfile;
import bd.mediwish.user.UserRepository;
import bd.mediwish.user.UserRole;
import bd.mediwish.web.StaleUpdateException;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.PageImpl;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class DiscountServiceTest {
    private final DiscountRepository discounts = mock(DiscountRepository.class);
    private final DiscountChangeRepository changes = mock(DiscountChangeRepository.class);
    private final ProductRepository products = mock(ProductRepository.class);
    private final CategoryRepository categories = mock(CategoryRepository.class);
    private final UserRepository users = mock(UserRepository.class);
    private final DiscountCalendar calendar = mock(DiscountCalendar.class);
    private final Instant now = Instant.parse("2026-10-09T00:00:00.123456789Z");
    private final LocalDate today = LocalDate.of(2026, 10, 9);
    private final UUID categoryId = UUID.randomUUID();
    private final UUID id = UUID.randomUUID();
    private final CatalogVersion catalogVersion = mock(CatalogVersion.class);
    private final DiscountService service = new DiscountService(discounts, changes, products, categories,
            users, calendar, Clock.fixed(now, ZoneOffset.UTC), catalogVersion);
    private CurrentUser actor(UserRole role) {
        return new CurrentUser(UUID.randomUUID(), UUID.randomUUID(),
                new UserProfile("synthetic.staff", "01700000000", null, role), Set.of(role), Set.of());
    }
    private Discount stored() {
        return new Discount(id, DiscountTargetType.CATEGORY, categoryId, DiscountKind.PERCENTAGE,
                new BigDecimal("10.00"), today, null, null, now);
    }
    private DiscountRequests.DiscountCreate create() {
        return new DiscountRequests.DiscountCreate(id, DiscountTargetType.CATEGORY, categoryId,
                DiscountKind.PERCENTAGE, BigDecimal.TEN, today, null);
    }
    @Test void onlyAnAdminCanInvokeCommandsBeforeAnyPersistenceAccess() {
        assertThatThrownBy(() -> service.create(create(), actor(UserRole.MODERATOR)))
                .isInstanceOf(CatalogAccessDeniedException.class);
        assertThatThrownBy(() -> service.end(id, 0, actor(UserRole.MODERATOR)))
                .isInstanceOf(CatalogAccessDeniedException.class);
        verifyNoInteractions(discounts, changes, products, categories, users, calendar, catalogVersion);
    }
    @Test void newCreateRecordsExactlyOneChangeAndUsesMicrosecondTimestamps() {
        var category = mock(Category.class);
        when(category.active()).thenReturn(true);
        when(categories.findById(categoryId)).thenReturn(Optional.of(category));
        when(calendar.today()).thenReturn(today);
        when(discounts.findById(id)).thenReturn(Optional.empty(), Optional.of(stored()));
        when(discounts.insertIfAbsent(eq(id), anyString(), isNull(), eq(categoryId), anyString(),
                any(), isNull(), eq(today), isNull(), any(), any())).thenReturn(1);
        assertThat(service.create(create(), actor(UserRole.ADMIN)).created()).isTrue();
        var capture = org.mockito.ArgumentCaptor.forClass(DiscountChange.class);
        verify(changes).save(capture.capture());
        assertThat(capture.getValue().changeType()).isEqualTo(DiscountChangeType.CREATED);
        assertThat(capture.getValue().occurredAt()).isEqualTo(Instant.parse("2026-10-09T00:00:00.123456Z"));
        verify(catalogVersion).markChanged();
    }
    @Test void aCreateWithABadTargetOrPriceWritesNothing() {
        when(calendar.today()).thenReturn(today);
        when(discounts.findById(id)).thenReturn(Optional.empty());
        var admin = actor(UserRole.ADMIN);
        var unknownProduct = UUID.randomUUID();
        var pricedProduct = UUID.randomUUID();
        var priced = mock(Product.class);
        when(priced.sellingPrice()).thenReturn(Money.parse("10"));
        when(products.findById(pricedProduct)).thenReturn(Optional.of(priced));
        var inactive = UUID.randomUUID();
        when(categories.findById(inactive)).thenReturn(Optional.of(mock(Category.class)));
        for (var target : List.of(UUID.randomUUID(), inactive)) {
            assertThatThrownBy(() -> service.create(new DiscountRequests.DiscountCreate(id, DiscountTargetType.CATEGORY,
                    target, DiscountKind.PERCENTAGE, BigDecimal.TEN, today, null), admin))
                    .as(target.equals(inactive) ? "inactive Category" : "unknown Category")
                    .isInstanceOfSatisfying(InvalidCatalogException.class,
                            error -> assertThat(error.field()).isEqualTo("targetId"));
        }
        assertThatThrownBy(() -> service.create(new DiscountRequests.DiscountCreate(id, DiscountTargetType.PRODUCT,
                unknownProduct, DiscountKind.PERCENTAGE, BigDecimal.TEN, today, null), admin))
                .as("unknown Product").isInstanceOfSatisfying(InvalidCatalogException.class,
                        error -> assertThat(error.field()).isEqualTo("targetId"));
        assertThatThrownBy(() -> service.create(new DiscountRequests.DiscountCreate(id, DiscountTargetType.PRODUCT,
                pricedProduct, DiscountKind.FLAT, BigDecimal.TEN, today, null), admin))
                .as("flat value equal to the selling price").isInstanceOf(DiscountExceedsPriceException.class);
        verify(discounts, never()).insertIfAbsent(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any());
        verifyNoInteractions(changes, catalogVersion);
    }
    @Test void createReplayPrecedesCalendarAndTargetStateRules() {
        when(calendar.today()).thenReturn(today.plusDays(4));
        when(discounts.findById(id)).thenReturn(Optional.of(stored()));
        assertThat(service.create(create(), actor(UserRole.ADMIN)).created()).isFalse();
        verify(categories, never()).findById(any());
        verify(discounts, never()).insertIfAbsent(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any());
        verifyNoInteractions(changes, catalogVersion);
    }
    @Test void createReplayWithChangedIntentConflicts() {
        when(calendar.today()).thenReturn(today);
        when(discounts.findById(id)).thenReturn(Optional.of(stored()));
        var request = new DiscountRequests.DiscountCreate(id, DiscountTargetType.CATEGORY, categoryId,
                DiscountKind.PERCENTAGE, new BigDecimal("11"), today, null);
        assertThatThrownBy(() -> service.create(request, actor(UserRole.ADMIN)))
                .isInstanceOf(IdConflictException.class);
        verifyNoInteractions(changes);
    }
    @Test void identicalUpdatePrecedesVersionAndChangedIntentIsStale() {
        when(calendar.today()).thenReturn(today);
        when(discounts.findByIdForUpdate(id)).thenReturn(Optional.of(stored()));
        var admin = actor(UserRole.ADMIN);
        assertThat(service.update(id, new DiscountRequests.DiscountUpdate(DiscountKind.PERCENTAGE,
                BigDecimal.TEN, today, null, 99), admin).version()).isZero();
        assertThatThrownBy(() -> service.update(id, new DiscountRequests.DiscountUpdate(DiscountKind.PERCENTAGE,
                new BigDecimal("11"), today, null, 99), admin)).isInstanceOf(StaleUpdateException.class);
        assertThatThrownBy(() -> service.update(id, new DiscountRequests.DiscountUpdate(DiscountKind.PERCENTAGE,
                new BigDecimal("101"), today, null, 0), admin)).isInstanceOf(InvalidCatalogException.class);
        assertThatThrownBy(() -> service.end(id, 99, admin)).as("end of an active Discount at an old version")
                .isInstanceOf(StaleUpdateException.class);
        var unknown = UUID.randomUUID();
        assertThatThrownBy(() -> service.update(unknown, new DiscountRequests.DiscountUpdate(DiscountKind.PERCENTAGE,
                BigDecimal.TEN, today, null, 0), admin)).as("update of an unknown id")
                .isInstanceOf(CatalogNotFoundException.class);
        assertThatThrownBy(() -> service.end(unknown, 0, admin)).as("end of an unknown id")
                .isInstanceOf(CatalogNotFoundException.class);
        verifyNoInteractions(changes, catalogVersion);
        verify(discounts, never()).flush();
    }
    @Test void endingAnAlreadyEndedDiscountIsAReadOnlyReplayWhateverTheVersion() {
        var discount = stored();
        discount.end(null, now);
        when(calendar.today()).thenReturn(today);
        when(discounts.findByIdForUpdate(id)).thenReturn(Optional.of(discount));
        var admin = actor(UserRole.ADMIN);
        assertThat(service.end(id, 99, admin).status()).isEqualTo(DiscountStatus.ENDED);
        // An update of it: the stored terms replay at any version; other terms are refused, a stale version first.
        var same = new DiscountRequests.DiscountUpdate(DiscountKind.PERCENTAGE, BigDecimal.TEN, today, null, 99);
        assertThat(service.update(id, same, admin).status()).isEqualTo(DiscountStatus.ENDED);
        var changed = new BigDecimal("11");
        assertThatThrownBy(() -> service.update(id,
                new DiscountRequests.DiscountUpdate(DiscountKind.PERCENTAGE, changed, today, null, 0), admin))
                .isInstanceOf(StaleUpdateException.class);
        assertThatThrownBy(() -> service.update(id,
                new DiscountRequests.DiscountUpdate(DiscountKind.PERCENTAGE, changed, today, null, 1), admin))
                .isInstanceOf(DiscountEndedException.class);
        verifyNoInteractions(changes, catalogVersion);
        verify(discounts, never()).flush();
    }
    @Test void mixedTargetsWithTheSameUuidKeepTheirOwnNamesAndCategoryCounts() {
        var productDiscount = new Discount(UUID.randomUUID(), DiscountTargetType.PRODUCT, categoryId,
                DiscountKind.PERCENTAGE, BigDecimal.TEN, today, null, null, now);
        var categoryDiscount = stored();
        var productName = mock(ProductRepository.ProductName.class);
        when(productName.getProductId()).thenReturn(categoryId);
        when(productName.getName()).thenReturn("Product target");
        when(products.findNamesById(List.of(categoryId))).thenReturn(List.of(productName));
        when(categories.findAllById(List.of(categoryId)))
                .thenReturn(List.of(new Category(categoryId, "Category target", null, now)));
        var productCount = mock(CategoryRepository.ProductCount.class);
        when(productCount.getCategoryId()).thenReturn(categoryId);
        when(productCount.getProductCount()).thenReturn(1L);
        when(categories.countProducts(List.of(categoryId))).thenReturn(List.of(productCount));
        when(calendar.today()).thenReturn(today);
        when(discounts.findActive(eq(today), any()))
                .thenReturn(new PageImpl<>(List.of(productDiscount, categoryDiscount)));
        var counts = mock(DiscountRepository.Counts.class);
        when(counts.getActive()).thenReturn(2L);
        when(counts.getScheduled()).thenReturn(0L);
        when(discounts.countActiveAndScheduled(today)).thenReturn(counts);

        var page = service.list(DiscountStatus.ACTIVE, 0, 20, actor(UserRole.ADMIN));

        assertThat(page.items()).extracting(DiscountView::id).containsExactly(productDiscount.id(), categoryDiscount.id());
        assertThat(page.items()).extracting(DiscountView::targetId).containsExactly(categoryId, categoryId);
        assertThat(page.items()).extracting(DiscountView::targetType)
                .containsExactly(DiscountTargetType.PRODUCT, DiscountTargetType.CATEGORY);
        assertThat(page.items()).extracting(DiscountView::targetName)
                .containsExactly("Product target", "Category target");
        assertThat(page.items()).extracting(DiscountView::productCount).containsExactly(null, 1L);
        assertThat(page.totalItems()).isEqualTo(2);
        assertThat(page.counts()).isEqualTo(new DiscountCounts(2, 0));
        verify(products).findNamesById(List.of(categoryId));
        verify(categories).findAllById(List.of(categoryId));
        verify(categories).countProducts(List.of(categoryId));
        verifyNoMoreInteractions(products, categories);
        verifyNoInteractions(changes, users);
    }
    @Test void tabCountsAreIndependentOfTheSelectedStatusAndCaptureTodayOncePerRequest() {
        when(calendar.today()).thenReturn(today);
        var counts = mock(DiscountRepository.Counts.class);
        when(counts.getActive()).thenReturn(3L);
        when(counts.getScheduled()).thenReturn(5L);
        when(discounts.countActiveAndScheduled(today)).thenReturn(counts);
        when(discounts.findActive(eq(today), any())).thenReturn(new PageImpl<>(List.of()));
        when(discounts.findScheduled(eq(today), any())).thenReturn(new PageImpl<>(List.of()));
        when(discounts.findEnded(eq(today), any())).thenReturn(new PageImpl<>(List.of()));
        for (DiscountStatus status : DiscountStatus.values()) {
            assertThat(service.list(status, 0, 20, actor(UserRole.ADMIN)).counts())
                    .isEqualTo(new DiscountCounts(3, 5));
        }
        verify(discounts, times(3)).countActiveAndScheduled(today);
        verify(calendar, times(3)).today();
    }

    // ---- Ticket 20 catalog version fan-out ----
    @Test void anUpdateAndAnEndMarkTheCatalogChanged() {
        when(calendar.today()).thenReturn(today);
        when(discounts.findByIdForUpdate(id)).thenReturn(Optional.of(stored()));
        service.update(id, new DiscountRequests.DiscountUpdate(DiscountKind.PERCENTAGE, new BigDecimal("11"), today,
                null, 0), actor(UserRole.ADMIN));
        verify(catalogVersion, times(1)).markChanged();
        when(discounts.findByIdForUpdate(id)).thenReturn(Optional.of(stored()));
        service.end(id, 0, actor(UserRole.ADMIN));
        verify(catalogVersion, times(2)).markChanged();
    }
}
