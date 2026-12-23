package bd.mediwish.auth;

import bd.mediwish.address.AddressRules;
import bd.mediwish.address.MovableAddressChangeCalendar;
import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.system.*;

import java.net.http.HttpResponse;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.*;

import static bd.mediwish.testsupport.ApiAssertions.*;
import static org.assertj.core.api.Assertions.*;

/**
 * The saved address book over real HTTP and PostgreSQL: contract, default promotion, ownership, bounded command costs
 * and the weekly and monthly change limits on the Dhaka calendar.
 */
@Tag("integration") @Tag("contract") @Tag("regression") @Tag("security")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AddressBookIT {
    static final Instant FIXED=Instant.parse("2030-01-16T06:00:00Z");
    private final AuthApi api = AuthApi.start(MovableAddressChangeCalendar.class);
    @AfterAll void close() throws Exception { api.close(); }
    @BeforeEach void reset() { calendar().set(FIXED); }
    @AfterEach void privacy(CapturedOutput output) { api.assertLogsOmitSecrets(output); }

    @SuppressWarnings("unchecked")
    static List<Map<String,Object>> items(HttpResponse<String> response) {
        return (List<Map<String,Object>>) json(response).get("items");
    }
    @SuppressWarnings("unchecked")
    static Map<String,Object> allowance(HttpResponse<String> response) { return (Map<String,Object>)json(response).get("changeAllowance"); }
    static Map<String,Object> item(HttpResponse<String> response, UUID id) {
        return items(response).stream().filter(i -> id.toString().equals(i.get("id"))).findFirst().orElseThrow();
    }
    static long version(Map<String,Object> item) { return ((Number)item.get("version")).longValue(); }
    static AuthApi.Address fields(Map<String,Object> item) {
        return new AuthApi.Address((String)item.get("label"), (String)item.get("recipientName"),
                (String)item.get("mobile"), (String)item.get("addressLine"), (String)item.get("city"));
    }
    static String edit(Map<String,Object> item, AuthApi.Address fields, boolean isDefault) {
        return AuthApi.addressEdit(fields, isDefault, version(item));
    }
    static String fingerprint(AuthApi api, AuthApi.User user) throws Exception {
        return api.database().single("SELECT coalesce(md5(string_agg(a::text, '|' ORDER BY a.id)), '') "
                + "FROM saved_addresses a WHERE user_id = ?", String.class, api.userId(user));
    }
    private MovableAddressChangeCalendar.Calendar calendar() { return api.app().bean(MovableAddressChangeCalendar.Calendar.class); }
    private void at(String instant) { calendar().set(Instant.parse(instant)); }
    private HttpResponse<String> create(String token, UUID id) throws Exception {
        var response = api.postAddress(token, AuthApi.addressBody(id, api.newAddress(), false));
        assertThat(response.statusCode()).isEqualTo(201);
        assertThat(json(response)).containsOnlyKeys("accountState", "limit", "changeAllowance", "items");
        for (var item : items(response)) assertThat(item).containsOnlyKeys("id", "label", "recipientName", "mobile", "addressLine", "city", "isDefault", "version");
        assertThat(allowance(response)).containsOnlyKeys("perWeek", "perMonth", "remainingThisWeek", "remainingThisMonth");
        return response;
    }
    private UUID created(String token) throws Exception { UUID id=UUID.randomUUID(); create(token,id); return id; }
    private HttpResponse<String> change(String token,UUID id) throws Exception {
        var old=item(api.addresses(token),id);
        return api.putAddress(token,id,edit(old,api.newAddress(),(boolean)old.get("isDefault")));
    }
    private void changes(String token,UUID id,int count) throws Exception {
        for(int i=0;i<count;i++) assertThat(change(token,id).statusCode()).isEqualTo(200);
    }
    private void allowance(String token,int week,int month) throws Exception {
        assertThat(allowance(api.addresses(token))).isEqualTo(Map.of("perWeek",5,"perMonth",10,"remainingThisWeek",week,"remainingThisMonth",month));
    }
    /** The response's allowance and the stored change rows must tell the same count. */
    private void used(HttpResponse<String> response,AuthApi.User user,int count) throws Exception {
        assertThat(allowance(response)).as("allowance after %d counted changes",count)
                .isEqualTo(Map.of("perWeek",5,"perMonth",10,"remainingThisWeek",5-count,"remainingThisMonth",10-count));
        assertThat(api.changeRows(user)).as("change rows").isEqualTo(count);
    }
    private void seedChange(AuthApi.User user,Instant time) throws Exception {
        api.database().update("INSERT INTO saved_address_changes(id,user_id,changed_at) VALUES(?,?,?)",UUID.randomUUID(),api.userId(user),Timestamp.from(time));
    }

    @Test void theFullRoundTripPromotesTheOldestSurvivorAndBumpsItsVersion() throws Exception {
        var user = api.registered(); String token = api.signIn(user).accessToken();
        UUID first=UUID.randomUUID(), second=UUID.randomUUID(), third=UUID.randomUUID();
        create(token,first); create(token,second);
        var seed=api.newAddress();
        var bengali=new AuthApi.Address(seed.label(),api.track("বাংলাদেশের গ্রাহক"),seed.mobile(),api.track("বাড়ি দশ সড়ক বিশ"),api.track("ঢাকা শহর বাংলাদেশ"));
        var book=api.postAddress(token,AuthApi.addressBody(third,bengali,false));
        assertThat(book.statusCode()).isEqualTo(201);
        assertThat(fields(item(api.addresses(token),third))).as("Bengali recipient, street and city").isEqualTo(bengali);
        var target=item(book,second); var draft=api.newAddress();
        book=api.putAddress(token,second,edit(target,draft,true));
        assertThat(book.statusCode()).isEqualTo(200);
        assertThat(item(book,first)).containsEntry("isDefault",false).containsEntry("version",1);
        assertThat(item(book,second)).containsEntry("isDefault",true).containsEntry("version",1);
        book=api.deleteAddress(token,second,version(item(book,second)));
        assertThat(item(book,first)).containsEntry("isDefault",true).containsEntry("version",2);
        assertError(api.putAddress(token,first,AuthApi.addressEdit(api.newAddress(),true,1)),409,"STALE_UPDATE");
        book=api.deleteAddress(token,first,version(item(book,first)));
        book=api.deleteAddress(token,third,version(item(book,third)));
        assertThat(items(book)).isEmpty(); assertThat(api.changeRows(user)).isEqualTo(4);

        // E2E case 37: two equal creation times. The database compares ids as bytes, so 7fff... comes before 8000...
        var tied=api.registered(); String tiedToken=api.signIn(tied).accessToken(); UUID userId=api.userId(tied);
        UUID removed=UUID.randomUUID(), lower=UUID.fromString("7fffffff-ffff-ffff-ffff-ffffffffffff"),
                higher=UUID.fromString("80000000-0000-0000-0000-000000000000");
        create(tiedToken,removed); create(tiedToken,higher); create(tiedToken,lower);
        assertThat(api.database().update("UPDATE saved_addresses SET created_at = (SELECT created_at FROM saved_addresses "
                + "WHERE user_id = ? AND id = ?) WHERE user_id = ? AND id IN (?, ?)",userId,removed,userId,lower,higher)).isEqualTo(2);
        var promoted=api.deleteAddress(tiedToken,removed,0);
        assertThat(promoted.statusCode()).isEqualTo(200);
        assertThat(item(promoted,lower)).as("equal creation times: the lower id is promoted")
                .containsEntry("isDefault",true).containsEntry("version",1);
        assertThat(item(promoted,higher)).containsEntry("isDefault",false).containsEntry("version",0);
    }
    @Test void fullBooksReplayEarlierCreatesAndRefuseOtherIds() throws Exception {
        var user=api.registered(); String token=api.signIn(user).accessToken(); UUID id=UUID.randomUUID();
        var draft=api.newAddress(); String body=AuthApi.addressBody(id,draft,false);
        assertThat(api.postAddress(token,body).statusCode()).isEqualTo(201);
        UUID second=created(token); created(token);
        assertThat(api.postAddress(token,body).statusCode()).isEqualTo(200);
        assertError(api.postAddress(token,AuthApi.addressBody(UUID.randomUUID(),draft,false)),409,"ADDRESS_BOOK_FULL");
        assertError(api.postAddress(token,AuthApi.addressBody(id,api.newAddress(),false)),409,"ID_CONFLICT");
        assertThat(items(api.addresses(token))).hasSize(3); assertThat(api.changeRows(user)).isEqualTo(3);

        // E2E case 15: a replay that asks for the default, with extra spaces, changes nothing
        var current=item(api.addresses(token),second);
        assertThat(api.putAddress(token,second,edit(current,fields(current),true)).statusCode()).isEqualTo(200);
        String before=fingerprint(api,user);
        var padded=new AuthApi.Address("  "+draft.label()+"  ","  "+draft.recipientName()+"  ","  "+draft.mobile()+"  ",
                "  "+draft.addressLine()+"  ","  "+draft.city()+"  ");
        var replay=api.postAddress(token,AuthApi.addressBody(id,padded,true));
        assertThat(replay.statusCode()).isEqualTo(200);
        assertThat(item(replay,id)).as("a replay never moves the default").containsEntry("isDefault",false);
        assertThat(fingerprint(api,user)).isEqualTo(before); assertThat(api.changeRows(user)).isEqualTo(4);

        // a create sent again after its address was removed creates it again
        assertThat(api.deleteAddress(token,id,version(item(replay,id))).statusCode()).isEqualTo(200);
        assertThat(api.postAddress(token,body).statusCode()).isEqualTo(201);
        assertThat(items(api.addresses(token))).hasSize(3);
        assertThat(api.changeRows(user)).as("the second create of the id counts too").isEqualTo(5);
    }
    @Test void malformedAndRefusedCommandsAreBoundedAndChangeNothing() throws Exception {
        var user=api.registered(); String token=api.signIn(user).accessToken(); UUID id=UUID.randomUUID();
        var target=item(create(token,id),id); String before=fingerprint(api,user);
        String valid=AuthApi.addressBody(UUID.randomUUID(),api.newAddress(),false);
        assertError(api.postAddress(token,valid.replaceFirst("\"city\":\"[^\"]*\"","\"city\":null")),400,"INVALID_REQUEST");
        assertError(api.postAddress(token,"{"),400,"INVALID_REQUEST");
        String bad="AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA";
        assertError(api.postAddress(token,AuthApi.addressBody(id,api.newAddress(),false).replace(id.toString(),bad)),400,"INVALID_REQUEST");
        assertError(api.send("PUT","/api/user/me/addresses/"+bad,Map.of("Authorization","Bearer "+token,"Content-Type","application/json"),AuthApi.addressEdit(api.newAddress(),true,0)),400,"INVALID_REQUEST");
        assertError(api.send("DELETE","/api/user/me/addresses/"+bad+"?version=0",Map.of("Authorization","Bearer "+token),null),400,"INVALID_REQUEST");
        assertError(api.putAddress(token,id,AuthApi.addressEdit(api.newAddress(),true,1)),409,"STALE_UPDATE");
        assertError(api.deleteAddress(token,id,1),409,"STALE_UPDATE");
        assertError(api.putAddress(token,id,edit(target,fields(target),false)),400,"INVALID_REQUEST");
        assertThat(fingerprint(api,user)).isEqualTo(before); assertThat(api.changeRows(user)).isOne();
    }
    @Test void closingAccountsReadButCannotChangeTheirBook() throws Exception {
        var user=api.registered(); String token=api.signIn(user).accessToken(); UUID id=UUID.randomUUID();
        create(token,id); String before=fingerprint(api,user); api.accountState(user,"CLOSURE_REQUESTED");
        assertThat(json(api.addresses(token))).containsEntry("accountState","CLOSURE_REQUESTED");
        assertError(api.postAddress(token,AuthApi.addressBody(UUID.randomUUID(),api.newAddress(),false)),409,"ACCOUNT_CLOSING");
        assertError(api.putAddress(token,id,AuthApi.addressEdit(api.newAddress(),true,0)),409,"ACCOUNT_CLOSING");
        assertError(api.deleteAddress(token,id,0),409,"ACCOUNT_CLOSING");
        assertThat(fingerprint(api,user)).isEqualTo(before); assertThat(api.changeRows(user)).isOne();
    }
    @Test void aMutationUsesABoundedNumberOfStatements() throws Exception {
        var stats=api.app().bean(EntityManagerFactory.class).unwrap(SessionFactory.class).getStatistics();
        stats.setStatisticsEnabled(true);
        try {
            for(String command:List.of("create","update","delete")) {
                long small=measure(stats,command,command.equals("create")?1:2,false);
                long large=measure(stats,command,command.equals("create")?2:3,false);
                assertThat(large).as(command+" count does not grow with book").isLessThanOrEqualTo(small);
                assertThat(large).isLessThanOrEqualTo(25);
            }
            measure(stats,"create",2,true); measure(stats,"delete",3,true);
        } finally { stats.setStatisticsEnabled(false); }
    }
    private long measure(org.hibernate.stat.Statistics stats,String command,int size,boolean defaultChange) throws Exception {
        var user=api.registered(); String token=api.signIn(user).accessToken(); UUID first=UUID.randomUUID(), last=first;
        for(int i=0;i<size;i++) { last=UUID.randomUUID(); if(i==0)first=last; create(token,last); }
        UUID target=defaultChange?first:last;
        var current=item(api.addresses(token),target); stats.clear();
        var response=switch(command) {
            case "create" -> api.postAddress(token,AuthApi.addressBody(UUID.randomUUID(),api.newAddress(),defaultChange));
            case "update" -> api.putAddress(token,target,edit(current,api.newAddress(),false));
            default -> api.deleteAddress(token,target,version(current));
        };
        assertThat(response.statusCode()).isEqualTo(command.equals("create")?201:200);
        return stats.getPrepareStatementCount();
    }
    /** Ticket 25 (8.2): a placed account Order with one line and its outbox row, and no foreign key into the book. */
    @Test void addressChangesWriteOnlyTheAddressTables() throws Exception {
        var user=api.registered(); String token=api.signIn(user).accessToken(); order(user);
        var before=fingerprints(); assertThat(before.get("orders")).startsWith("1:"); assertThat(before.get("order_lines")).startsWith("1:");
        UUID first=created(token), second=created(token); var book=api.addresses(token); var target=item(book,second);
        assertThat(api.putAddress(token,second,edit(target,api.newAddress(),true)).statusCode()).isEqualTo(200);
        assertThat(api.deleteAddress(token,first,version(item(api.addresses(token),first))).statusCode()).isEqualTo(200);
        changes(token,second,2);
        assertError(api.postAddress(token,AuthApi.addressBody(UUID.randomUUID(),api.newAddress(),false)),409,"ADDRESS_CHANGE_LIMIT_REACHED");
        var after=fingerprints(); assertThat(after.remove("saved_addresses")).isNotEqualTo(before.remove("saved_addresses"));
        assertThat(after.remove("saved_address_changes")).isNotEqualTo(before.remove("saved_address_changes"));
        assertThat(after).isEqualTo(before); assertThat(api.changeRows(user)).isEqualTo(5);
        assertThat(api.database().single("""
            SELECT count(*) FROM information_schema.referential_constraints r
            JOIN information_schema.constraint_column_usage c ON c.constraint_schema=r.unique_constraint_schema
              AND c.constraint_name=r.unique_constraint_name
            WHERE c.table_schema=? AND c.table_name='saved_addresses'
            """,Long.class,api.database().schema())).as("no table references saved_addresses").isZero();
    }
    private void order(AuthApi.User user) throws Exception {
        UUID userId=api.database().single("SELECT id FROM users WHERE username=?",UUID.class,user.username()), order=UUID.randomUUID();
        api.database().update("INSERT INTO orders(id,tracking_number,status,payment_method,customer_user_id,placement_id,request_fingerprint,"
                +"recipient_name,mobile,address_line,city,items_total,saving_total,delivery_fee,original_total,priced_on,placed_at) "
                +"VALUES(?,'MW-0000-0001','PLACED','COD',?,?,?,'Recipient','01700000009','House 1','City',20.00,0.00,17.25,37.25,DATE '2020-01-15',now())",
                order,userId,UUID.randomUUID(),"f".repeat(64));
        api.database().update("INSERT INTO order_lines(order_id,line_number,item_type,item_id,name,sale_unit,require_validation,quantity,"
                +"selling_price,unit_price,unit_saving,line_total) VALUES(?,1,'PRODUCT',?,'Synthetic','1 piece',false,2,10.00,10.00,0.00,20.00)",
                order,UUID.randomUUID());
        api.database().update("INSERT INTO outbox_events(id,event_type,order_id,created_at) VALUES(?,'ORDER_PLACED',?,now())",UUID.randomUUID(),order);
    }
    private Map<String,String> fingerprints() throws Exception {
        var tables=api.database().query("""
          SELECT table_name FROM information_schema.tables WHERE table_schema=? AND table_type='BASE TABLE'
          AND table_name NOT IN ('user_sessions','user_session_refresh_tokens') AND table_name NOT LIKE 'databasechangelog%'
          ORDER BY table_name
          """,r -> r.getString(1),api.database().schema());
        Map<String,String> values=new TreeMap<>();
        for(String table:tables) values.put(table,api.database().single("SELECT count(*)::text||':'||coalesce(md5(string_agg(t::text,'|' ORDER BY t::text)),'') FROM \""+table.replace("\"","\"\"")+"\" t",String.class));
        return values;
    }
    @Test void anotherUsersBookIsNeverListedOrChanged() throws Exception {
        var owner=api.registered(); var other=api.registered(); api.removeRole(other,"CUSTOMER"); api.grantRole(other,"MODERATOR");
        String a=api.signIn(owner).accessToken(), b=api.signIn(other).accessToken();
        UUID id=created(a); created(a); created(a); changes(a,id,2); assertThat(api.changeRows(owner)).isEqualTo(5);
        allowance(b,5,10);
        created(b); created(b);
        String before=fingerprint(api,owner); var original=items(api.addresses(a)); var target=item(api.addresses(a),id);
        assertThat(items(api.addresses(b))).noneMatch(i -> id.toString().equals(i.get("id")));
        assertError(api.putAddress(b,id,AuthApi.addressEdit(api.newAddress(),true,0)),404,"NOT_FOUND");
        assertError(api.deleteAddress(b,id,0),404,"NOT_FOUND");
        var response=api.postAddress(b,AuthApi.addressBody(id,fields(target),false)); assertThat(response.statusCode()).isEqualTo(201);
        assertThat(items(response)).hasSize(3); assertThat(fingerprint(api,owner)).isEqualTo(before); assertThat(items(api.addresses(a))).isEqualTo(original);
    }
    @Test void theSixthChangeInADhakaWeekIsRefusedAndOnlyRealChangesCount() throws Exception {
        var user=api.registered(); String token=api.signIn(user).accessToken(); used(api.addresses(token),user,0);
        UUID first=UUID.randomUUID(), second=UUID.randomUUID(), third=UUID.randomUUID();
        used(create(token,first),user,1); used(create(token,second),user,2); used(create(token,third),user,3);

        var current=item(api.addresses(token),first);
        used(api.postAddress(token,AuthApi.addressBody(first,fields(current),false)),user,3);
        assertError(api.postAddress(token,AuthApi.addressBody(UUID.randomUUID(),api.newAddress(),false)),409,"ADDRESS_BOOK_FULL");
        assertError(api.postAddress(token,"{}"),400,"INVALID_REQUEST");
        assertError(api.putAddress(token,first,AuthApi.addressEdit(api.newAddress(),true,99)),409,"STALE_UPDATE");
        assertError(api.postAddress(token,AuthApi.addressBody(first,api.newAddress(),false)),409,"ID_CONFLICT");
        assertError(api.putAddress(token,UUID.randomUUID(),AuthApi.addressEdit(api.newAddress(),true,0)),
                404,"NOT_FOUND");
        used(api.addresses(token),user,3);

        var edited=change(token,first); used(edited,user,4);
        var unchanged=item(edited,first);
        used(api.putAddress(token,first,edit(unchanged,fields(unchanged),true)),user,4);
        var target=item(edited,second);
        var moved=api.putAddress(token,second,edit(target,fields(target),true));
        used(moved,user,5);
        assertThat(item(moved,first)).as("a default move raises two versions").containsEntry("version",2).containsEntry("isDefault",false);
        assertThat(item(moved,second)).containsEntry("version",1).containsEntry("isDefault",true);

        // E2E case 14: an identical edit at zero allowance
        var atZero=item(moved,second);
        var identical=api.putAddress(token,second,edit(atZero,fields(atZero),true));
        assertThat(identical.statusCode()).isEqualTo(200); used(identical,user,5);

        String before=fingerprint(api,user);
        assertError(change(token,second),409,"ADDRESS_CHANGE_LIMIT_REACHED");
        assertThat(fingerprint(api,user)).isEqualTo(before); assertThat(api.changeRows(user)).isEqualTo(5);
        var removed=api.deleteAddress(token,second,version(item(api.addresses(token),second)));
        assertThat(removed.statusCode()).isEqualTo(200); used(removed,user,5);
        assertThat(item(removed,first)).containsEntry("isDefault",true);
        assertError(api.postAddress(token,AuthApi.addressBody(UUID.randomUUID(),api.newAddress(),false)),409,"ADDRESS_CHANGE_LIMIT_REACHED");
        assertThat(api.changeRows(user)).isEqualTo(5);
    }
    @ParameterizedTest @ValueSource(strings={"week start","month across weeks","week across two months","rows at the exact ends"})
    void weekAndMonthLimitsFollowTheirDhakaBoundaries(String boundary) throws Exception {
        var user=api.registered(); String token=api.signIn(user).accessToken();
        switch(boundary) {
            case "week start" -> {
                UUID id=created(token); changes(token,id,3);
                at("2030-01-20T17:59:59.999999Z"); changes(token,id,1);
                assertThat(api.changeTimes(user)).contains(Instant.parse("2030-01-20T17:59:59.999999Z"));
                assertError(change(token,id),409,"ADDRESS_CHANGE_LIMIT_REACHED"); allowance(token,0,5);
                at("2030-01-20T18:00:00Z"); allowance(token,5,5); changes(token,id,1); allowance(token,4,4);
            }
            case "month across weeks" -> {
                at("2030-01-08T06:00:00Z"); UUID id=created(token); changes(token,id,4);
                at("2030-01-15T06:00:00Z"); changes(token,id,5);
                at("2030-01-22T06:00:00Z"); assertError(change(token,id),409,"ADDRESS_CHANGE_LIMIT_REACHED");
                at("2030-01-31T17:59:59.999999Z"); allowance(token,5,0); assertError(change(token,id),409,"ADDRESS_CHANGE_LIMIT_REACHED");
                at("2030-01-31T18:00:00Z"); allowance(token,5,10); changes(token,id,1);
            }
            case "week across two months" -> {
                at("2029-12-31T06:00:00Z"); UUID id=created(token); changes(token,id,2);
                at("2030-01-02T06:00:00Z"); changes(token,id,2);
                at("2030-01-03T06:00:00Z"); assertError(change(token,id),409,"ADDRESS_CHANGE_LIMIT_REACHED"); allowance(token,0,8);
                at("2030-01-06T18:00:00Z"); allowance(token,5,8); assertThat(api.changeTimes(user)).hasSize(5);
                changes(token,id,1); allowance(token,4,7); assertThat(api.changeTimes(user)).hasSize(3);
                assertThat(api.changeTimes(user)).allMatch(t -> !t.isBefore(Instant.parse("2029-12-31T18:00:00Z")));
                changes(token,id,4); assertError(change(token,id),409,"ADDRESS_CHANGE_LIMIT_REACHED"); allowance(token,0,3);
            }
            case "rows at the exact ends" -> {
                UUID id=created(token);
                // The month starts where the Dhaka year does: 2029-12-31T18:00:00Z.
                var windows=AddressRules.changeWindows(FIXED);
                api.database().update("DELETE FROM saved_address_changes WHERE user_id=?",api.userId(user));
                for(Instant time:List.of(windows.monthStart(),windows.weekStart(),windows.weekEnd(),windows.monthEnd())) seedChange(user,time);
                // The week contains only its start; January contains month start, week start and week end.
                allowance(token,4,7);
                assertThat(api.changeRows(user)).isEqualTo(4); changes(token,id,1); allowance(token,3,6);
                assertThat(api.changeRows(user)).isEqualTo(5);
            }
            default -> fail("Unknown boundary "+boundary);
        }
    }
    @Test void overriddenWeeklyAndMonthlyLimitsAreEnforcedIndependently() throws Exception {
        try(var overridden=AuthApi.start(Map.of("app.addresses.change-limits.per-week",2,"app.addresses.change-limits.per-month",3),MovableAddressChangeCalendar.class)) {
            var clock=overridden.app().bean(MovableAddressChangeCalendar.Calendar.class); clock.set(FIXED);
            var user=overridden.registered(); String token=overridden.signIn(user).accessToken(); UUID id=UUID.randomUUID();
            var created=overridden.postAddress(token,AuthApi.addressBody(id,overridden.newAddress(),false));
            assertThat(created.statusCode()).isEqualTo(201);
            assertThat(allowance(created)).isEqualTo(Map.of("perWeek",2,"perMonth",3,"remainingThisWeek",1,"remainingThisMonth",2));
            var second=overridden.putAddress(token,id,AuthApi.addressEdit(overridden.newAddress(),true,0));
            assertThat(second.statusCode()).isEqualTo(200);
            String before=fingerprint(overridden,user);
            assertError(overridden.putAddress(token,id,AuthApi.addressEdit(overridden.newAddress(),true,1)),409,"ADDRESS_CHANGE_LIMIT_REACHED");
            assertThat(fingerprint(overridden,user)).as("the weekly limit").isEqualTo(before); assertThat(overridden.changeRows(user)).isEqualTo(2);

            clock.set(Instant.parse("2030-01-23T06:00:00Z"));
            var third=overridden.putAddress(token,id,AuthApi.addressEdit(overridden.newAddress(),true,1));
            assertThat(third.statusCode()).isEqualTo(200);
            assertThat(allowance(third)).isEqualTo(Map.of("perWeek",2,"perMonth",3,"remainingThisWeek",1,"remainingThisMonth",0));
            before=fingerprint(overridden,user);
            assertError(overridden.putAddress(token,id,AuthApi.addressEdit(overridden.newAddress(),true,2)),409,"ADDRESS_CHANGE_LIMIT_REACHED");
            assertThat(fingerprint(overridden,user)).as("the monthly limit").isEqualTo(before); assertThat(overridden.changeRows(user)).isEqualTo(3);
        }
    }
    @Test void pruningUsesTheEarlierCutoffAndOnlySuccessfulChangesCommitIt() throws Exception {
        String[] instants={"2030-01-02T06:00:00Z","2030-01-16T06:00:00Z","2030-04-03T06:00:00Z"};
        int[] comparisons={-1,1,0};
        for(int i=0;i<instants.length;i++) {
            Instant now=Instant.parse(instants[i]); calendar().set(now);
            var windows=AddressRules.changeWindows(now);
            assertThat(Integer.signum(windows.weekStart().compareTo(windows.monthStart()))).isEqualTo(comparisons[i]);
            Instant early=windows.weekStart().isBefore(windows.monthStart())?windows.weekStart():windows.monthStart();
            Instant late=windows.weekStart().isAfter(windows.monthStart())?windows.weekStart():windows.monthStart();
            var user=api.registered(); String token=api.signIn(user).accessToken(); UUID id=created(token);
            api.database().update("DELETE FROM saved_address_changes WHERE user_id=?",api.userId(user));
            List<Instant> seeded=List.of(early.minusNanos(1000),early,late.plusNanos(1000));
            for(Instant time:seeded) seedChange(user,time);
            var old=item(api.addresses(token),id); assertThat(api.changeTimes(user)).isEqualTo(seeded);
            assertThat(api.postAddress(token,AuthApi.addressBody(id,fields(old),false)).statusCode()).isEqualTo(200);
            assertThat(api.putAddress(token,id,AuthApi.addressEdit(fields(old),true,99)).statusCode()).isEqualTo(200);
            assertError(api.putAddress(token,id,AuthApi.addressEdit(api.newAddress(),true,99)),409,"STALE_UPDATE");
            assertError(api.postAddress(token,"{}"),400,"INVALID_REQUEST");
            assertThat(api.changeTimes(user)).isEqualTo(seeded);
            try(var failure=api.failCommitsWhere("saved_addresses","UPDATE","NEW.user_id='"+api.userId(user)+"'::uuid")) {
                assertError(change(token,id),500,"INTERNAL_ERROR");
                assertThat(api.changeTimes(user)).isEqualTo(seeded);
                assertThat(item(api.addresses(token),id)).isEqualTo(old);
            }
            changes(token,id,1);
            assertThat(api.changeTimes(user)).containsExactly(early,late.plusNanos(1000),now);
            long count=api.changeRows(user);
            assertThat(api.deleteAddress(token,id,version(item(api.addresses(token),id))).statusCode()).isEqualTo(200);
            assertThat(api.changeRows(user)).isEqualTo(count);
        }

        // a refusal at the limit rolls its pruning back, and a removal never prunes
        calendar().set(FIXED); var user=api.registered(); String token=api.signIn(user).accessToken(); UUID id=created(token);
        seedChange(user,AddressRules.changeWindows(FIXED).monthStart().minusNanos(1000));
        for(int i=0;i<4;i++) seedChange(user,FIXED);
        var before=api.changeTimes(user); assertThat(before).hasSize(6); allowance(token,0,5);
        assertError(change(token,id),409,"ADDRESS_CHANGE_LIMIT_REACHED");
        assertThat(api.changeTimes(user)).isEqualTo(before);
        assertThat(api.deleteAddress(token,id,0).statusCode()).isEqualTo(200);
        assertThat(api.changeTimes(user)).isEqualTo(before); allowance(token,0,5);
    }
}
