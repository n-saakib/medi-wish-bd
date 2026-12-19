package bd.mediwish.user;

import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Optional;
import java.util.Collection;
import java.util.List;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import java.util.UUID;

public interface UserRepository extends JpaRepository<User, UUID> {
    boolean existsByUsername(String username);
    boolean existsByMobile(String mobile);
    boolean existsByMobileAndIdNot(String mobile, UUID id);
    boolean existsByEmailIgnoreCaseAndIdNot(String email, UUID id);
    Optional<User> findByUsername(String username);
    Optional<User> findByMobile(String mobile);
    Optional<User> findByEmailIgnoreCase(String email);

    /** Reads the owner-only profile without loading roles. */
    @Query("select new bd.mediwish.user.ProfileView(user.username, user.fullName, user.mobile, user.email, "
            + "user.dateOfBirth, user.accountState, user.profileVersion) from User user where user.id = :id")
    Optional<ProfileView> findProfileById(@Param("id") UUID id);

    @Query("select count(user) > 0 from User user join user.roles role where role = :role")
    boolean existsByRole(@Param("role") UserRole role);

    /** Serializes a User's profile and provisioning changes; take it before any other lock of that User's rows. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select user from User user where user.id = :id")
    Optional<User> findByIdForUpdate(@Param("id") UUID id);

    /** Account-recovery completion: one locking read by username, so no stale managed User needs refreshing. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select user from User user where user.username = :username")
    Optional<User> findByUsernameForUpdate(@Param("username") String username);

    /** Password sign-in locks the current User before creating a session. */
    @Lock(LockModeType.PESSIMISTIC_READ)
    @Query("select user from User user where user.id = :id")
    Optional<User> findByIdForShare(@Param("id") UUID id);

    /** Role changes lock actor and target in PostgreSQL UUID order. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select user from User user where user.id in :ids order by user.id")
    List<User> findAllByIdForUpdate(@Param("ids") Collection<UUID> ids);

    /** Account Closure sweep (Ticket 47): the next page of closing account ids after {@code after}, in id order. */
    @Query(value = "select u.id from users u where u.account_state = 'CLOSURE_REQUESTED' and u.id > :after "
            + "order by u.id limit :limit", nativeQuery = true)
    List<UUID> findClosingIdsAfter(@Param("after") UUID after, @Param("limit") int limit);

    /**
     * Prefix is escaped for LIKE and includes its trailing wildcard; null means no filter. Closed accounts are left out:
     * their profile is gone and they are no role-change target (Ticket 47).
     */
    @Query(value = """
            select u.* from users u join user_roles r on r.user_id = u.id
            where u.account_state <> 'CLOSED'
              and (cast(:prefix as text) is null or u.username like :prefix escape '\\')
              and (cast(:role as text) is null or r.role = :role)
            order by u.username collate "C"
            """, countQuery = """
            select count(*) from users u join user_roles r on r.user_id = u.id
            where u.account_state <> 'CLOSED'
              and (cast(:prefix as text) is null or u.username like :prefix escape '\\')
              and (cast(:role as text) is null or r.role = :role)
            """, nativeQuery = true)
    Page<User> search(@Param("prefix") String prefix, @Param("role") String role, Pageable pageable);
    interface Username {
        UUID getUserId();
        String getUsername();
    }

    /** Batch scalar projection: discount views and derived history need no role collections. */
    @Query("select u.id as userId, u.username as username from User u where u.id in :ids")
    List<Username> findUsernamesById(@Param("ids") Collection<UUID> ids);
}
