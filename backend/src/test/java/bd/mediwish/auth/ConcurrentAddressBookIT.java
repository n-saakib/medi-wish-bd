package bd.mediwish.auth;
import bd.mediwish.address.*;
import bd.mediwish.user.AccountClosingException;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import java.net.http.HttpResponse;
import java.sql.Connection;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import static bd.mediwish.testsupport.ApiAssertions.*;
import static bd.mediwish.auth.AddressBookIT.*;
import static org.assertj.core.api.Assertions.*;

@Tag("integration") @Tag("recovery") @TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ConcurrentAddressBookIT {
    private final AuthApi api=AuthApi.start(MovableAddressChangeCalendar.class);
    @AfterAll void close() throws Exception { api.close(); }
    @BeforeEach void reset() { api.app().bean(MovableAddressChangeCalendar.Calendar.class).reset(); }
    private AddressBookService service() { return api.app().bean(AddressBookService.class); }
    private UUID create(String token) throws Exception {
        UUID id=UUID.randomUUID(); assertThat(api.postAddress(token,AuthApi.addressBody(id,api.newAddress(),false)).statusCode()).isEqualTo(201); return id;
    }
    private AddressFields fields(AuthApi.Address address) { return new AddressFields(address.label(),address.recipientName(),address.mobile(),address.addressLine(),address.city()); }
    private void fiveChanges(String token,UUID id,int edits) throws Exception {
        for(int i=0;i<edits;i++) { var old=item(api.addresses(token),id); assertThat(api.putAddress(token,id,edit(old,api.newAddress(),(boolean)old.get("isDefault"))).statusCode()).isEqualTo(200); }
    }
    @ParameterizedTest @ValueSource(strings={"create","edit"})
    void twoWritesWaitingOnTheUserLockPassALimitOnlyOnce(String write) throws Exception {
        boolean creating=write.equals("create");
        api.app().bean(MovableAddressChangeCalendar.Calendar.class).set(AddressBookIT.FIXED);
        var user=api.registered(); String token=api.signIn(user).accessToken(); UUID first=create(token),second=create(token); UUID userId=api.userId(user);
        // a create has room for one more address; an edit has one change of the week left
        if(!creating) fiveChanges(token,first,2);
        var book=api.addresses(token); var a=item(book,first); var b=item(book,second);
        try(var gate=lock(userId); var executor=Executors.newVirtualThreadPerTaskExecutor()) {
            var one=executor.submit(() -> creating?createOutcome(userId):updateOutcome(userId,first,a));
            var two=executor.submit(() -> creating?createOutcome(userId):updateOutcome(userId,second,b));
            awaitBlocked(gate,2); gate.commit();
            assertThat(List.of(one.get(10,TimeUnit.SECONDS),two.get(10,TimeUnit.SECONDS)))
                    .containsExactlyInAnyOrder("saved",creating?"full":"limit");
        }
        invariant(user,creating?3:2);
        assertThat(api.changeRows(user)).isEqualTo(creating?3:5);
    }
    private String createOutcome(UUID userId) {
        try { assertThat(service().create(userId,UUID.randomUUID(),fields(api.newAddress()),false).created()).isTrue(); return "saved"; }
        catch(AddressBookFullException expected) { return "full"; }
    }
    private String updateOutcome(UUID user,UUID id,Map<String,Object> old) {
        try { service().update(user,id,fields(api.newAddress()),(boolean)old.get("isDefault"),version(old)); return "saved"; }
        catch(AddressChangeLimitException expected) { return "limit"; }
    }
    @Test void concurrentCreatesIntoAnEmptyBookLeaveExactlyOneDefault() throws Exception {
        var user=api.registered(); String token=api.signIn(user).accessToken();
        try(var executor=Executors.newVirtualThreadPerTaskExecutor()) {
            var start=new CountDownLatch(1); List<Future<HttpResponse<String>>> requests=new ArrayList<>();
            for(int i=0;i<3;i++) { var body=AuthApi.addressBody(UUID.randomUUID(),api.newAddress(),false); requests.add(executor.submit(() -> {start.await();return api.postAddress(token,body);})); }
            start.countDown(); for(var request:requests) assertThat(request.get(10,TimeUnit.SECONDS).statusCode()).isEqualTo(201);
        }
        invariant(user,3);
    }
    @Test void racingDefaultMovesAndDefaultDeletionNeverLeaveZeroOrTwoDefaults() throws Exception {
        for(int round=0;round<20;round++) {
            var user=api.registered(); String token=api.signIn(user).accessToken(); UUID first=create(token), second=create(token); create(token);
            var target=item(api.addresses(token),second);
            var results=AuthApi.race(() -> api.deleteAddress(token,first,0),() -> api.putAddress(token,second,edit(target,AddressBookIT.fields(target),true)));
            for(var result:results) if(result.statusCode()!=200) assertError(result,409,"STALE_UPDATE");
            invariant(user,items(api.addresses(token)).size());
        }
        twoMovesOfTheDefaultBothApply();
    }
    /** E2E-12-41: two edits that each make a different non-default address the default. */
    private void twoMovesOfTheDefaultBothApply() throws Exception {
        api.app().bean(MovableAddressChangeCalendar.Calendar.class).set(AddressBookIT.FIXED);
        var user=api.registered(); String token=api.signIn(user).accessToken(); UUID first=create(token), second=create(token), third=create(token);
        var book=api.addresses(token); var a=item(book,second); var b=item(book,third);
        var results=AuthApi.race(() -> api.putAddress(token,second,edit(a,AddressBookIT.fields(a),true)),
                () -> api.putAddress(token,third,edit(b,AddressBookIT.fields(b),true)));
        assertThat(results).as("two default moves").extracting(HttpResponse::statusCode).containsExactly(200,200);
        invariant(user,3);
        var after=api.addresses(token);
        UUID winner=Boolean.TRUE.equals(item(after,second).get("isDefault"))?second:third;
        UUID other=winner.equals(second)?third:second;
        assertThat(item(after,winner)).containsEntry("isDefault",true).containsEntry("version",1);
        assertThat(item(after,first)).containsEntry("isDefault",false).containsEntry("version",1);
        assertThat(item(after,other)).containsEntry("isDefault",false).containsEntry("version",2);
        assertThat(api.changeRows(user)).as("three creates and two moves, the whole weekly allowance of five").isEqualTo(5);
    }
    /** E2E-12-36/37: two requests that name one new id, or edit one version. */
    @Test void racingWritesOfOneAddressAdmitOneWinner() throws Exception {
        var user=api.registered(); String token=api.signIn(user).accessToken();
        UUID id=UUID.randomUUID(); String body=AuthApi.addressBody(id,api.newAddress(),false);
        assertThat(AuthApi.race(() -> api.postAddress(token,body),() -> api.postAddress(token,body))).as("one create sent twice")
                .extracting(HttpResponse::statusCode).containsExactlyInAnyOrder(201,200);
        UUID second=UUID.randomUUID(); String one=AuthApi.addressBody(second,api.newAddress(),false), two=AuthApi.addressBody(second,api.newAddress(),false);
        oneOfTwoWins(AuthApi.race(() -> api.postAddress(token,one),() -> api.postAddress(token,two)),201,"ID_CONFLICT");
        var stored=item(api.addresses(token),id);
        String left=edit(stored,api.newAddress(),true), right=edit(stored,api.newAddress(),true);
        oneOfTwoWins(AuthApi.race(() -> api.putAddress(token,id,left),() -> api.putAddress(token,id,right)),200,"STALE_UPDATE");
        assertThat(item(api.addresses(token),id)).containsEntry("version",1);
        assertThat(api.changeRows(user)).as("two creates and one edit").isEqualTo(3);
        invariant(user,2);
    }
    private static void oneOfTwoWins(List<HttpResponse<String>> results,int won,String refused) {
        assertThat(results).extracting(HttpResponse::statusCode).containsExactlyInAnyOrder(won,409);
        assertError(results.stream().filter(result -> result.statusCode()==409).findFirst().orElseThrow(),409,refused);
    }
    @Test void aClosureCommittedWhileACreateWaitsPreventsTheWrite() throws Exception {
        var user=api.registered(); UUID id=api.userId(user);
        try(var gate=lock(id); var executor=Executors.newVirtualThreadPerTaskExecutor()) {
            var request=executor.submit(() -> service().create(id,UUID.randomUUID(),fields(api.newAddress()),false));
            awaitBlocked(gate,1);
            try(var statement=gate.prepareStatement("UPDATE users SET account_state='CLOSURE_REQUESTED' WHERE id=?")){statement.setObject(1,id);statement.executeUpdate();}
            gate.commit(); assertThatThrownBy(() -> request.get(10,TimeUnit.SECONDS)).isInstanceOf(ExecutionException.class).hasCauseInstanceOf(AccountClosingException.class);
        }
        assertThat(api.database().single("SELECT count(*) FROM saved_addresses WHERE user_id=?",Long.class,id)).isZero(); assertThat(api.changeRows(user)).isZero();
    }
    @Test void aFailedCommitLeavesNoPartialRowAndARetrySucceeds() throws Exception {
        var user=api.registered(); String token=api.signIn(user).accessToken(); UUID id=UUID.randomUUID(); String body=AuthApi.addressBody(id,api.newAddress(),false);
        try(var failure=api.failCommitsWhere("saved_addresses","INSERT","NEW.user_id='"+api.userId(user)+"'::uuid")) {
            assertError(api.postAddress(token,body),500,"INTERNAL_ERROR"); assertThat(items(api.addresses(token))).isEmpty(); assertThat(api.changeRows(user)).isZero();
        }
        assertThat(api.postAddress(token,body).statusCode()).isEqualTo(201); assertThat(api.changeRows(user)).isOne(); invariant(user,1);
        assertThat(api.postAddress(token,body).statusCode()).isEqualTo(200); assertThat(api.changeRows(user)).isOne();
    }
    private void invariant(AuthApi.User user,int count) throws Exception {
        assertThat(api.database().single("SELECT count(*) FROM saved_addresses WHERE user_id=?",Long.class,api.userId(user))).isEqualTo(count);
        assertThat(api.database().single("SELECT count(*) FROM saved_addresses WHERE user_id=? AND is_default",Long.class,api.userId(user))).isOne();
    }
    private Connection lock(UUID id) throws Exception {
        var connection=api.database().connect(); connection.setAutoCommit(false);
        try(var statement=connection.prepareStatement("SELECT id FROM users WHERE id=? FOR UPDATE")){statement.setObject(1,id);try(var row=statement.executeQuery()){assertThat(row.next()).isTrue();}}
        return connection;
    }
    private void awaitBlocked(Connection gate,int count) throws Exception {
        int pid; try(var statement=gate.createStatement();var row=statement.executeQuery("SELECT pg_backend_pid()")){assertThat(row.next()).isTrue();pid=row.getInt(1);}
        long deadline=System.nanoTime()+Duration.ofSeconds(2).toNanos();
        String sql="""
            WITH RECURSIVE blocked(pid) AS (
              SELECT pid FROM pg_stat_activity WHERE datname=current_database() AND usename=current_user AND ?=ANY(pg_blocking_pids(pid))
              UNION SELECT a.pid FROM pg_stat_activity a JOIN blocked b ON b.pid=ANY(pg_blocking_pids(a.pid))
              WHERE a.datname=current_database() AND a.usename=current_user
            ) SELECT count(*) FROM blocked
            """;
        while(System.nanoTime()<deadline){if(api.database().single(sql,Long.class,pid)>=count)return;Thread.sleep(10);}
        fail("Expected "+count+" blocked PostgreSQL transactions");
    }
}
