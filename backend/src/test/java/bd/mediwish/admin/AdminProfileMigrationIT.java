package bd.mediwish.admin;

import bd.mediwish.testsupport.TestDatabase;
import liquibase.*;
import liquibase.database.DatabaseFactory;
import liquibase.database.jvm.JdbcConnection;
import liquibase.resource.ClassLoaderResourceAccessor;
import org.junit.jupiter.api.*;
import java.sql.SQLException;
import java.util.*;
import static org.assertj.core.api.Assertions.*;

/** Additive upgrade compatibility, fresh install, audit constraints and retained evidence after deletion. */
@Tag("integration") @Tag("migration")
class AdminProfileMigrationIT {
    @Test void upgradeFromImmediatelyBefore020PreservesEveryExistingFixtureRow() throws Exception {
        try(var db=TestDatabase.create()) {
            migrate(db,true); UUID user=user(db,"01700000001"), session=UUID.randomUUID();
            db.update("INSERT INTO user_sessions(id,user_id,created_at,expires_at,last_used_at) VALUES(?,?,now(),now()+interval '30 days',now())",session,user);
            db.update("INSERT INTO current_password_attempt_limits(user_id,window_started_at,attempts) VALUES(?,now(),1)",user);
            db.update("INSERT INTO saved_addresses(user_id,id,recipient_name,mobile,address_line,city,is_default,created_at,updated_at) VALUES(?,?,'Synthetic Recipient','01700000000','Synthetic Road','Synthetic City',true,now(),now())",user,UUID.randomUUID());
            var tables=List.of("users","user_roles","user_sessions","current_password_attempt_limits","saved_addresses"); var before=new HashMap<String,List<String>>();
            for(String table:tables)before.put(table,rows(db,table));
            migrate(db,false);
            for(String table:tables)assertThat(rows(db,table)).isEqualTo(before.get(table));
            assertThat(db.single("SELECT count(*) FROM admin_profile_access_events",Long.class)).isZero();
        }
    }
    @Test void theCompleteChangelogInstallsOnAnEmptySchema() throws Exception {
        try(var db=TestDatabase.create()) {
            migrate(db,false); assertThat(db.single("SELECT count(*) FROM databasechangelog WHERE id='020-admin-profile-access'",Long.class)).isOne();
            assertThat(db.single("SELECT count(*) FROM admin_profile_access_events",Long.class)).isZero();
        }
    }
    @Test void constraintsBoundEveryMetadataShapeAndDeletionNullsBothForeignKeys() throws Exception {
        try(var db=TestDatabase.create()) {
            migrate(db,false); UUID actor=user(db,"01700000001"),subject=user(db,"01700000002"),view=UUID.randomUUID(),search=UUID.randomUUID();
            db.update("INSERT INTO admin_profile_access_events(id,occurred_at,actor_user_id,subject_user_id,kind,data_groups,request_id) VALUES(?,now(),?,?,'PROFILE_VIEW','PROFILE,ADDRESSES','migration-view')",view,actor,subject);
            db.update("INSERT INTO admin_profile_access_events(id,occurred_at,actor_user_id,kind,data_groups,result_count,filter_kind,request_id) VALUES(?,now(),?,'PROFILE_SEARCH','SUMMARY',1,'USERNAME','migration-search')",search,actor);
            failure(() -> copy(db,view,"kind","'UNKNOWN'"),"ck_admin_profile_access_kind");
            for(var change:Map.of("filter_kind","'USERNAME'","data_groups","'SUMMARY'","result_count","1").entrySet())
                failure(() -> copy(db,view,change.getKey(),change.getValue()),"ck_admin_profile_access_view");
            failure(() -> copy(db,search,"subject_user_id","'"+subject+"'::uuid"),"ck_admin_profile_access_search");
            for(String count:List.of("NULL","-1","51"))failure(() -> copy(db,search,"result_count",count),"ck_admin_profile_access_search");
            failure(() -> copy(db,search,"filter_kind","'UNKNOWN'"),"ck_admin_profile_access_search");
            failure(() -> copy(db,search,"data_groups","'PROFILE,ADDRESSES'"),"ck_admin_profile_access_search");
            db.update("DELETE FROM users WHERE id=?",subject);
            assertThat(db.single("SELECT subject_user_id IS NULL AND actor_user_id=? FROM admin_profile_access_events WHERE id=?",Boolean.class,actor,view)).isTrue();
            db.update("DELETE FROM users WHERE id=?",actor);
            assertThat(db.single("SELECT count(*) FROM admin_profile_access_events WHERE actor_user_id IS NULL AND subject_user_id IS NULL",Long.class)).isEqualTo(2);
        }
    }
    private static void copy(TestDatabase db,UUID source,String column,String value) throws Exception {
        var columns=List.of("occurred_at","actor_user_id","subject_user_id","kind","data_groups","filter_kind","result_count","request_id");
        var expressions=columns.stream().map(name -> name.equals(column)?value:name).toList();
        db.update("INSERT INTO admin_profile_access_events(id,"+String.join(",",columns)+") SELECT ?,"+String.join(",",expressions)+" FROM admin_profile_access_events WHERE id=?",UUID.randomUUID(),source);
    }
    private static void failure(org.assertj.core.api.ThrowableAssert.ThrowingCallable action,String constraint) {
        assertThatThrownBy(action).isInstanceOf(SQLException.class).satisfies(e -> {
            assertThat(((SQLException)e).getSQLState()).isEqualTo("23514"); assertThat(e.getMessage()).contains(constraint);
        });
    }
    private static List<String> rows(TestDatabase db,String table) throws Exception {
        String row=table.equals("users") ? "(to_jsonb(r) - 'closure_requested_at' - 'closed_at')::text" : "r::text";
        return db.query("SELECT " + row + " FROM " + table + " r ORDER BY 1",r -> r.getString(1));
    }
    private static UUID user(TestDatabase db,String mobile) throws Exception {
        UUID id=UUID.randomUUID(); db.update("WITH u AS (INSERT INTO users(id,username,mobile,password_hash,created_at) VALUES(?,?,?,'synthetic-verifier',now()) RETURNING id) INSERT INTO user_roles(user_id,role) SELECT id,'CUSTOMER' FROM u",id,"migration_"+id,mobile); return id;
    }
    private static void migrate(TestDatabase db,boolean stop) throws Exception {
        try(var resources=new ClassLoaderResourceAccessor(); var connection=db.connect()) {
            var target=DatabaseFactory.getInstance().findCorrectDatabaseImplementation(new JdbcConnection(connection));
            target.setDefaultSchemaName(db.schema()); target.setLiquibaseSchemaName(db.schema());
            try(var migrations=new Liquibase("db/changelog/db.changelog-master.yaml",resources,target)) {
                if(stop) {
                    var changes=migrations.getDatabaseChangeLog().getChangeSets(); int index=0;
                    while(index<changes.size()&&!changes.get(index).getId().equals("020-admin-profile-access"))index++;
                    assertThat(index).isLessThan(changes.size()); migrations.update(index,new Contexts(),new LabelExpression());
                } else migrations.update(new Contexts(),new LabelExpression());
            }
        }
    }
}
