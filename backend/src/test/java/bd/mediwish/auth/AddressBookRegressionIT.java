package bd.mediwish.auth;
import org.junit.jupiter.api.*;
import java.util.*;
import static bd.mediwish.testsupport.ApiAssertions.*;
import static bd.mediwish.auth.AddressBookIT.*;
import static org.assertj.core.api.Assertions.*;

@Tag("integration") @Tag("regression") @TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AddressBookRegressionIT {
    private final AuthApi api=AuthApi.start();
    @AfterAll void close() throws Exception { api.close(); }
    private UUID create(String token) throws Exception {
        UUID id=UUID.randomUUID(); assertThat(api.postAddress(token,AuthApi.addressBody(id,api.newAddress(),false)).statusCode()).isEqualTo(201); return id;
    }
    @Test void addressChangesWriteOnlyTheAddressTables() throws Exception {
        var user=api.registered(); String token=api.signIn(user).accessToken(); order(user);
        var before=fingerprints(); assertThat(before.get("orders")).startsWith("1:"); assertThat(before.get("order_lines")).startsWith("1:");
        UUID first=create(token), second=create(token); var book=api.addresses(token); var target=item(book,second);
        assertThat(api.putAddress(token,second,edit(target,api.newAddress(),true)).statusCode()).isEqualTo(200);
        assertThat(api.deleteAddress(token,first,version(item(api.addresses(token),first))).statusCode()).isEqualTo(200);
        var after=fingerprints(); assertThat(after.remove("saved_addresses")).isNotEqualTo(before.remove("saved_addresses"));
        assertThat(after.remove("saved_address_changes")).isNotEqualTo(before.remove("saved_address_changes"));
        assertThat(after).isEqualTo(before); assertThat(api.changeRows(user)).isEqualTo(3);
    }
    @Test void profileAndMobileEditsNeverTouchSavedAddresses() throws Exception {
        var user=api.registered(); String token=api.signIn(user).accessToken(); var address=api.newAddress();
        address=new AuthApi.Address(address.label(),address.recipientName(),user.mobile(),address.addressLine(),address.city());
        assertThat(api.postAddress(token,AuthApi.addressBody(UUID.randomUUID(),address,false)).statusCode()).isEqualTo(201);
        String before=fingerprint(api,user); long changes=api.changeRows(user);
        String name=api.track("Profile Independence Name");
        assertThat(api.putProfile(token,api.profileEdit(user,0,name,null)).statusCode()).isEqualTo(200);
        String mobile=api.newUser().mobile();
        assertThat(api.putProfileWithPassword(token,1,name,user.email(),mobile,null,user.password()).statusCode()).isEqualTo(200);
        assertThat(json(api.profileOf(token))).containsEntry("mobile",mobile);
        assertThat(fingerprint(api,user)).isEqualTo(before); assertThat(api.changeRows(user)).isEqualTo(changes);
    }
    @Test void noTableReferencesSavedAddresses() throws Exception {
        assertThat(api.database().single("""
            SELECT count(*) FROM information_schema.referential_constraints r
            JOIN information_schema.constraint_column_usage c ON c.constraint_schema=r.unique_constraint_schema
              AND c.constraint_name=r.unique_constraint_name
            WHERE c.table_schema=? AND c.table_name='saved_addresses'
            """,Long.class,api.database().schema())).isZero();
    }
    @Test void anotherUsersBookIsNeverListedOrChanged() throws Exception {
        var owner=api.registered(); var other=api.registered(); String a=api.signIn(owner).accessToken(), b=api.signIn(other).accessToken();
        UUID id=create(a); create(a); create(a); create(b); create(b);
        String before=fingerprint(api,owner); var original=items(api.addresses(a)); var target=item(api.addresses(a),id);
        assertThat(items(api.addresses(b))).noneMatch(i -> id.toString().equals(i.get("id")));
        assertError(api.putAddress(b,id,AuthApi.addressEdit(api.newAddress(),true,0)),404,"NOT_FOUND");
        assertError(api.deleteAddress(b,id,0),404,"NOT_FOUND");
        var response=api.postAddress(b,AuthApi.addressBody(id,fields(target),false)); assertThat(response.statusCode()).isEqualTo(201);
        assertThat(items(response)).hasSize(3); assertThat(fingerprint(api,owner)).isEqualTo(before); assertThat(items(api.addresses(a))).isEqualTo(original);
    }
    /** Ticket 25 (8.2): a placed account Order with one line and its outbox row, so address commands are seen to leave Orders alone. */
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
}
