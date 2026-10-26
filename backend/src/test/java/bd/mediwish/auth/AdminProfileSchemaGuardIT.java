package bd.mediwish.auth;

import org.hibernate.resource.jdbc.spi.StatementInspector;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.hibernate.autoconfigure.HibernatePropertiesCustomizer;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.system.*;
import org.springframework.context.annotation.Bean;
import java.util.*;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.regex.Pattern;
import static org.assertj.core.api.Assertions.*;

/** Pins profile data access to the accepted tables, with the authenticated-request baseline removed. */
@Tag("integration") @TestInstance(TestInstance.Lifecycle.PER_CLASS) @ExtendWith(OutputCaptureExtension.class)
class AdminProfileSchemaGuardIT {
    private final AuthApi api=AuthApi.start(SqlCaptureConfiguration.class);
    @AfterAll void close() throws Exception { api.close(); }
    @AfterEach void privacy(CapturedOutput output) { api.assertLogsOmitSecrets(output); }
    @Test void searchAndDetailReadOnlyProfileTablesAndInsertOnlyAccessMetadata() throws Exception {
        var admin=api.verifiedAdmin(); var target=api.registered(); UUID id=api.userId(target);
        var capture=api.app().bean(SqlCapture.class); capture.sql.clear();
        assertThat(api.staffMe(admin.token()).statusCode()).isEqualTo(200); var baseline=tables(capture.sql);
        for(boolean search:List.of(true,false)) {
            capture.sql.clear();
            var response=search?api.profileSearch(admin.token(),Map.of("username",target.username())):api.adminProfile(admin.token(),id);
            assertThat(response.statusCode()).isEqualTo(200); var statements=List.copyOf(capture.sql);
            var found=tables(statements); var added=new HashSet<>(found); added.removeAll(baseline);
            assertThat(added).isSubsetOf("users","user_roles","user_mobile_changes","saved_addresses","admin_profile_access_events");
            assertThat(found).noneMatch(name -> name.contains("order")||name.contains("guest"));
            var writes=statements.stream().filter(sql -> sql.startsWith("insert ")||sql.startsWith("update ")||sql.startsWith("delete ")).toList();
            assertThat(writes).hasSize(1).allSatisfy(sql -> assertThat(sql).matches("insert into (?:[a-z0-9_]+\\.)?admin_profile_access_events.*"));
            assertThat(found).contains("admin_profile_access_events");
            if(search)assertThat(found).contains("users","user_roles");
            else assertThat(found).contains("users","user_roles","user_mobile_changes","saved_addresses");
        }
        assertThat(api.database().single("SELECT count(*) FROM information_schema.tables WHERE table_schema=? AND (table_name LIKE '%order%' OR table_name LIKE '%guest%')",Long.class,api.database().schema())).isZero();
    }
    private static Set<String> tables(List<String> statements) {
        var pattern=Pattern.compile("(?:from|join|into|update)\\s+(?:[a-z0-9_]+\\.)?([a-z0-9_]+)"); var tables=new HashSet<String>();
        for(String sql:statements){var matcher=pattern.matcher(sql); while(matcher.find())tables.add(matcher.group(1));} return tables;
    }
    static final class SqlCapture implements StatementInspector {
        final List<String> sql=new CopyOnWriteArrayList<>();
        @Override public String inspect(String statement){sql.add(statement.toLowerCase(Locale.ROOT)); return statement;}
    }
    @TestConfiguration(proxyBeanMethods=false) static class SqlCaptureConfiguration {
        @Bean SqlCapture sqlCapture(){return new SqlCapture();}
        @Bean HibernatePropertiesCustomizer captureStatements(SqlCapture capture){return properties -> properties.put("hibernate.session_factory.statement_inspector",capture);}
    }
}
