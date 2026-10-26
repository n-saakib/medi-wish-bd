package bd.mediwish.admin;

import bd.mediwish.user.AccountState;
import bd.mediwish.user.User;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.repository.Repository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/** Scalar reads keep contacts out of list pages and credentials out of both projections. */
public interface AdminProfileReadRepository extends Repository<User, UUID> {
    @Query(value = """
            select u.id from users u
            where u.account_state in (:states)
              and (cast(:prefix as text) is null or u.username like :prefix escape '\\')
              and (cast(:mobile as text) is null or u.mobile = :mobile)
              and (cast(:email as text) is null or upper(u.email) = upper(:email))
            order by u.username collate "C"
            """, countQuery = """
            select count(*) from users u
            where u.account_state in (:states)
              and (cast(:prefix as text) is null or u.username like :prefix escape '\\')
              and (cast(:mobile as text) is null or u.mobile = :mobile)
              and (cast(:email as text) is null or upper(u.email) = upper(:email))
            """, nativeQuery = true)
    Page<UUID> searchIds(@Param("states") Collection<String> states, @Param("prefix") String prefix,
                         @Param("mobile") String mobile, @Param("email") String email, Pageable pageable);

    @Query("select new bd.mediwish.admin.ProfileSummary(u.id, u.username, u.fullName, r, u.accountState, u.createdAt) "
            + "from User u join u.roles r where u.id in :ids and u.accountState in :states")
    List<ProfileSummary> summaries(@Param("ids") Collection<UUID> ids, @Param("states") Collection<AccountState> states);

    @Query("select new bd.mediwish.admin.ProfileRow(u.id, u.username, r, u.createdAt, u.fullName, u.mobile, "
            + "u.mobileVerified, change.newMobile, u.email, u.dateOfBirth, u.accountState, u.profileVersion) "
            + "from User u join u.roles r left join MobileChange change on change.userId = u.id "
            + "where u.id = :id and u.accountState in :states")
    Optional<ProfileRow> profile(@Param("id") UUID id, @Param("states") Collection<AccountState> states);
}
