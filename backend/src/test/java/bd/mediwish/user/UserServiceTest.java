package bd.mediwish.user;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.security.crypto.password.PasswordEncoder;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class UserServiceTest {
    @Mock UserRepository users;
    @Mock PasswordEncoder passwords;
    private UserService service;

    @BeforeEach
    void setUp() {
        service = new UserService(users, passwords, new UserIdentifierNormalizer());
    }

    @Test
    void registersNormalizedUserWithCustomerRoleWithoutPersistingPlaintextPassword() {
        // The password keeps its outer spaces.
        String password = "  a-valid-password  ";
        when(passwords.encode(password)).thenReturn("encoded");
        when(users.saveAndFlush(any())).thenAnswer(invocation -> invocation.getArgument(0));
        User user = service.register(" Alice_1 ", " 01700000000 ", " A@Example.com ", password);

        assertThat(user.username()).isEqualTo("alice_1");
        assertThat(user.mobile()).isEqualTo("01700000000");
        assertThat(user.email()).isEqualTo("a@example.com");
        assertThat(user.passwordHash()).isEqualTo("encoded");
        assertThat(user.passwordHash()).doesNotContain("a-valid-password");
        assertThat(user.roles()).containsExactly(UserRole.CUSTOMER);
        verify(passwords).encode(password);
    }

    @ParameterizedTest
    @ValueSource(strings = {"username", "mobile"})
    void aTakenUsernameOrMobileIsRejectedWithoutHashingOrSaving(String taken) {
        if (taken.equals("username")) when(users.existsByUsername("alice_1")).thenReturn(true);
        else when(users.existsByMobile("01700000000")).thenReturn(true);

        assertThatThrownBy(() -> service.register("alice_1", "01700000000", null, "a-very-long-password"))
                .isInstanceOf(UserService.DuplicateUserException.class);
        verify(users, never()).saveAndFlush(any());
        verifyNoInteractions(passwords);
    }

    /** Ticket 65 U-B8: an 11-digit Bengali mobile registers and is stored in Latin digits. */
    @Test
    void storesAnElevenDigitBengaliMobileInLatinDigits() {
        when(passwords.encode("a-very-long-password")).thenReturn("encoded");
        when(users.saveAndFlush(any())).thenAnswer(invocation -> invocation.getArgument(0));

        assertThat(service.register("alice_1", "০১৭০০০০০০০০", null, "a-very-long-password").mobile())
                .isEqualTo("01700000000");
        verify(users).existsByMobile("01700000000");
    }

    @ParameterizedTest(name = "invalid {0}")
    @CsvSource(value = {
            "username, ab, 01700000000, NULL, a-very-long-password",
            "blank mobile, alice_1, '  \t ', NULL, a-very-long-password",
            "12 Bengali digits, alice_1, ০১৭০০০০০০০০০, NULL, a-very-long-password",
            "password, alice_1, 01700000000, NULL, ppppp",
            "email, alice_1, 01700000000, not-an-email, a-very-long-password"}, nullValues = "NULL")
    void eachInvalidFieldIsRefusedBeforeAnyLookupOrHashing(String field, String username, String mobile, String email,
            String password) {
        assertThatThrownBy(() -> service.register(username, mobile, email, password))
                .isInstanceOf(UserService.InvalidRegistrationException.class);
        verifyNoInteractions(users, passwords);
    }

    @Test
    void treatsBlankEmailAsAbsent() {
        when(passwords.encode("a-very-long-password")).thenReturn("encoded");
        when(users.saveAndFlush(any())).thenAnswer(invocation -> invocation.getArgument(0));

        User user = service.register("alice_1", "01700000000", "   ", "a-very-long-password");

        assertThat(user.email()).isNull();
    }

    @Test
    void turnsBarePostgresSqlExceptionUniquenessRaceIntoBoundedDuplicateError() {
        when(users.saveAndFlush(any())).thenThrow(new org.springframework.dao.DataIntegrityViolationException(
                "unique", new java.sql.SQLException("duplicate key", "23505")));

        assertThatThrownBy(() -> service.register("alice_1", "01700000000", null, "a-very-long-password"))
                .isInstanceOf(UserService.DuplicateUserException.class);
    }

    @Test
    void rethrowsAnIntegrityViolationThatIsNotAUniquenessRace() {
        var violation = new org.springframework.dao.DataIntegrityViolationException(
                "check", new java.sql.SQLException("check violation", "23514"));
        when(users.saveAndFlush(any())).thenThrow(violation);

        assertThatThrownBy(() -> service.register("alice_1", "01700000000", null, "a-very-long-password"))
                .isSameAs(violation);
    }
}
