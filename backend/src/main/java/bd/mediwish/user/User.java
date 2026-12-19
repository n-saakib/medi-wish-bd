package bd.mediwish.user;

import jakarta.persistence.CollectionTable;
import jakarta.persistence.Column;
import jakarta.persistence.ElementCollection;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.FetchType;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import org.hibernate.annotations.BatchSize;

import java.time.Instant;
import java.time.LocalDate;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.UUID;

@Entity
@Table(name = "users")
public class User {
    /** The password marker of a closed account: not an Argon2 verifier, so no sign-in or token ever accepts it. */
    public static final String CLOSED_PASSWORD = "!closed";

    @Id
    private UUID id;
    @Column(nullable = false, length = 50)
    private String username;
    @Column(length = 30)
    private String mobile;
    @Column(length = 320)
    private String email;
    @Column(name = "full_name", length = 100)
    private String fullName;
    @Column(name = "date_of_birth")
    private LocalDate dateOfBirth;
    @Column(name = "profile_version", nullable = false)
    private long profileVersion;
    @Enumerated(EnumType.STRING)
    @Column(name = "account_state", nullable = false, length = 24)
    private AccountState accountState;
    @Column(name = "closure_requested_at")
    private Instant closureRequestedAt;
    @Column(name = "closed_at")
    private Instant closedAt;
    @Column(name = "password_hash", nullable = false)
    private String passwordHash;
    @Column(name = "created_at", nullable = false)
    private Instant createdAt;
    @Column(name = "roles_version", nullable = false)
    private long rolesVersion;
    @BatchSize(size = 50)
    @ElementCollection(fetch = FetchType.EAGER)
    @CollectionTable(name = "user_roles", joinColumns = @JoinColumn(name = "user_id"))
    @Column(name = "role", nullable = false, length = 32)
    @Enumerated(EnumType.STRING)
    private Set<UserRole> roles = new LinkedHashSet<>();

    protected User() {}

    public User(String username, String mobile, String email, String passwordHash) {
        this.id = UUID.randomUUID();
        this.username = username;
        this.mobile = mobile;
        this.email = email;
        this.profileVersion = 0;
        this.accountState = AccountState.ACTIVE;
        this.passwordHash = passwordHash;
        this.createdAt = Instant.now();
        this.roles.add(UserRole.CUSTOMER);
    }

    public UUID id() { return id; }
    public String username() { return username; }
    public String mobile() { return mobile; }
    public String email() { return email; }
    public String fullName() { return fullName; }
    public LocalDate dateOfBirth() { return dateOfBirth; }
    public long profileVersion() { return profileVersion; }
    public AccountState accountState() { return accountState; }
    /** When Account Closure was requested; null while active, and for a closing account set outside the request. */
    public Instant closureRequestedAt() { return closureRequestedAt; }
    /** When closure completed (Ticket 47); null unless the account is {@code CLOSED}. */
    public Instant closedAt() { return closedAt; }
    public String passwordHash() { return passwordHash; }
    public Set<UserRole> roles() { return Collections.unmodifiableSet(roles); }

    public Instant createdAt() { return createdAt; }
    /** The User's one role (spec S6); any other number of assignments is a data fault, never guessed around. */
    public UserRole role() {
        if (roles.size() != 1) throw new IllegalStateException("A User must have exactly one role");
        return roles.iterator().next();
    }
    public long rolesVersion() { return rolesVersion; }
    public void bumpRolesVersion() { rolesVersion++; }
    public void updateProfile(String fullName, String mobile, String email, LocalDate dateOfBirth) {
        this.fullName = fullName;
        this.mobile = mobile;
        this.email = email;
        this.dateOfBirth = dateOfBirth;
    }
    /** The one writer of the account state (Ticket 46): only an active account can request closure, once. */
    public void requestClosure(Instant requestedAt) {
        java.util.Objects.requireNonNull(requestedAt);
        if (accountState != AccountState.ACTIVE) throw new AccountClosingException();
        accountState = AccountState.CLOSURE_REQUESTED;
        closureRequestedAt = requestedAt;
    }
    /**
     * The completion writer (Ticket 47), beside {@link #requestClosure}: only a closing account completes. It removes the
     * profile fields and the contacts, sets the unusable password marker, and replaces the username with
     * {@code closed:<id without dashes>} unless the account held a staff role ({@code heldStaffRole}), whose username
     * stays as the actor name of retained staff history. The id, role, creation and request times and the versions stay.
     */
    public void completeClosure(Instant closedAt, boolean heldStaffRole) {
        java.util.Objects.requireNonNull(closedAt);
        if (accountState != AccountState.CLOSURE_REQUESTED) throw new IllegalStateException("Only a closing account can complete closure");
        fullName = null;
        dateOfBirth = null;
        email = null;
        mobile = null;
        if (!heldStaffRole) username = "closed:" + id.toString().replace("-", "");
        passwordHash = CLOSED_PASSWORD;
        accountState = AccountState.CLOSED;
        this.closedAt = closedAt;
    }
    public void bumpProfileVersion() { profileVersion += 1; }
    /** Support-assisted recovery's new verifier; registration's constructor is the only other writer. Never for a closed account. */
    public void replacePasswordHash(String passwordHash) {
        java.util.Objects.requireNonNull(passwordHash);
        if (accountState == AccountState.CLOSED) throw new IllegalStateException("A closed account takes no password");
        this.passwordHash = passwordHash;
    }

    /** Replaces the one assignment; a repeated assignment does not dirty the collection. */
    public void replaceRole(UserRole role) {
        java.util.Objects.requireNonNull(role);
        if (role() == role) return;
        roles.clear();
        roles.add(role);
    }
}
