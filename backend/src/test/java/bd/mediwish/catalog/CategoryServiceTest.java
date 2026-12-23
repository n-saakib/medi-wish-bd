package bd.mediwish.catalog;

import bd.mediwish.web.StaleUpdateException;
import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import bd.mediwish.user.UserProfile;
import bd.mediwish.user.UserRole;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class CategoryServiceTest {
    private final CategoryRepository repository = mock(CategoryRepository.class);
    private final CatalogVersion catalogVersion = mock(CatalogVersion.class);
    private final CategoryService service = new CategoryService(repository,
            Clock.fixed(Instant.parse("2026-10-05T00:00:00Z"), ZoneOffset.UTC), catalogVersion);
    private final UUID id = UUID.fromString("f04e3668-068b-451f-9648-8cbe8ce90fc9");

    @ParameterizedTest(name = "page {0} of size {1} is addressable: {2}")
    @CsvSource({"107374183,20,false", "42949673,50,false", "107374182,20,true", "42949672,50,true",
            "2147483647,1,true"})
    void pageOffsetsAreLimitedToWhatTheDatabaseCanAddress(int page, int size, boolean accepted) {
        if (!accepted) {
            assertThatThrownBy(() -> service.list(true, page, size))
                    .isInstanceOf(InvalidCatalogException.class);
            verifyNoInteractions(repository);
            return;
        }
        when(repository.findPage(true, PageRequest.of(page, size)))
                .thenReturn(new PageImpl<>(List.of(), PageRequest.of(page, size), 0));
        var result = service.list(true, page, size);
        assertThat(result.items()).isEmpty();
        assertThat(result.page()).isEqualTo(page);
        assertThat(result.size()).isEqualTo(size);
        assertThat(result.totalItems()).isZero();
    }

    @Test
    void aRepeatedCreateReturnsTheStoredCategoryAndOtherContentIsAConflict() {
        var stored = new Category(id, "Pain relief", id, Instant.parse("2026-10-05T00:00:00Z"));
        when(repository.insertIfAbsent(eq(id), any(), eq(id), any())).thenReturn(0);
        when(repository.findById(id)).thenReturn(Optional.of(stored));

        var result = service.create(id, " Pain relief ", staff(UserRole.MODERATOR));

        assertThat(result.created()).isFalse();
        assertThat(result.value().name()).isEqualTo("Pain relief");
        for (String other : new String[] {"Different", "PAIN RELIEF"}) {
            assertThatThrownBy(() -> service.create(id, other, staff(UserRole.ADMIN))).as(other)
                    .isInstanceOf(IdConflictException.class);
        }
        verifyNoInteractions(catalogVersion);
    }

    @Test
    void aCustomerCannotInvokeTheCategoryServiceDirectly() {
        assertThatThrownBy(() -> service.create(id, "Pain relief", staff(UserRole.CUSTOMER)))
                .isInstanceOf(CatalogAccessDeniedException.class);
        verifyNoInteractions(repository);
        var stored = new Category(id, "Pain relief", id, Instant.parse("2026-10-05T00:00:00Z"));
        when(repository.findByIdForUpdate(id)).thenReturn(Optional.of(stored));
        assertThatThrownBy(() -> service.update(id, "Other", true, 0L, staff(UserRole.CUSTOMER)))
                .isInstanceOf(CatalogAccessDeniedException.class);
        verify(repository, never()).flush();
        verifyNoInteractions(catalogVersion);
    }

    @Test
    void unchangedCategoryRetrySucceedsWithAnOldVersionButChangedIntentIsStale() {
        var stored = new Category(id, "Pain relief", id, Instant.parse("2026-10-05T00:00:00Z"));
        when(repository.findByIdForUpdate(id)).thenReturn(Optional.of(stored));

        var identical = service.update(id, " Pain relief ", true, 99L, staff(UserRole.MODERATOR));
        assertThat(identical.version()).isZero();
        verify(repository, never()).flush();

        assertThatThrownBy(() -> service.update(id, "Other", true, 99L, staff(UserRole.MODERATOR)))
                .isInstanceOf(StaleUpdateException.class);
        assertThatThrownBy(() -> service.update(id, "x".repeat(81), true, 99L, staff(UserRole.MODERATOR)))
                .isInstanceOf(StaleUpdateException.class);
        verify(repository, never()).flush();
        verifyNoInteractions(catalogVersion);
    }

    private CurrentUser staff(UserRole role) {
        return new CurrentUser(id, UUID.randomUUID(), new UserProfile("staff", "01700000000", null, role),
                Set.of(role), Set.of("ROLE_" + role.name()));
    }

    @Test
    void categoryNamesCannotHideControlsThroughTrimmingOrNoOpDetection() {
        var stored = new Category(id, "Pain relief", id, Instant.parse("2026-10-05T00:00:00Z"));
        when(repository.findByIdForUpdate(id)).thenReturn(Optional.of(stored));
        for (String value : new String[] {"\u0000Pain relief", "Pain relief\u0000", "Pain relief\n"}) {
            assertThatThrownBy(() -> CategoryService.name(value)).isInstanceOf(InvalidCatalogException.class);
            assertThatThrownBy(() -> service.update(id, value, true, 0L, staff(UserRole.MODERATOR)))
                    .isInstanceOf(InvalidCatalogException.class);
            assertThatThrownBy(() -> service.update(id, value, true, 99L, staff(UserRole.MODERATOR)))
                    .isInstanceOf(StaleUpdateException.class);
        }
        for (String value : new String[] {" ", "x".repeat(81)}) {
            assertThatThrownBy(() -> service.update(id, value, true, 0L, staff(UserRole.MODERATOR)))
                    .as("%s characters", value.length()).isInstanceOf(InvalidCatalogException.class);
        }
        for (String value : new String[] {"   ", "x".repeat(81)}) {
            assertThatThrownBy(() -> service.create(id, value, staff(UserRole.MODERATOR)))
                    .as("create with %s characters", value.length()).isInstanceOf(InvalidCatalogException.class);
        }
        verify(repository, never()).insertIfAbsent(any(), any(), any(), any());
        when(repository.findById(id)).thenReturn(Optional.of(
                new Category(id, "x".repeat(80), id, Instant.parse("2026-10-05T00:00:00Z"))));
        service.create(id, "x".repeat(80), staff(UserRole.MODERATOR));
        verify(repository).insertIfAbsent(eq(id), eq("x".repeat(80)), eq(id), any());
        verify(repository, never()).flush();
        verifyNoInteractions(catalogVersion);
        assertThat(service.update(id, "x".repeat(80), true, 0L, staff(UserRole.MODERATOR)).name())
                .isEqualTo("x".repeat(80));
    }

    // ---- Ticket 20 catalog version fan-out ----

    @Test
    void aNewCategoryAndAWrittenUpdateMarkTheCatalogChanged() {
        var stored = new Category(id, "Pain relief", id, Instant.parse("2026-10-05T00:00:00Z"));
        when(repository.insertIfAbsent(eq(id), eq("Pain relief"), eq(id), any())).thenReturn(1);
        when(repository.findById(id)).thenReturn(Optional.of(stored));
        when(repository.findByIdForUpdate(id)).thenReturn(Optional.of(stored));

        assertThat(service.create(id, "Pain relief", staff(UserRole.MODERATOR)).created()).isTrue();
        verify(catalogVersion, org.mockito.Mockito.times(1)).markChanged();
        service.update(id, "Pain relief", false, 0L, staff(UserRole.MODERATOR));
        verify(catalogVersion, org.mockito.Mockito.times(2)).markChanged();
    }
}
