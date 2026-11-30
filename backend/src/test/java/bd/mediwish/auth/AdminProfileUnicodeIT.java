package bd.mediwish.auth;

import org.junit.jupiter.api.*;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.*;
import java.util.*;
import static bd.mediwish.testsupport.ApiAssertions.*;
import static bd.mediwish.auth.AdminProfileIT.*;
import static org.assertj.core.api.Assertions.*;

/** Non-Latin profile and address projection over the required UTF8 fixture. */
@Tag("integration") @TestInstance(TestInstance.Lifecycle.PER_CLASS) @ExtendWith(OutputCaptureExtension.class)
class AdminProfileUnicodeIT {
    private final AuthApi api=AuthApi.start();
    @BeforeAll void utf8() throws Exception {
        Assumptions.assumeTrue("UTF8".equals(api.database().single("SHOW server_encoding",String.class)),"Bengali requires UTF8 cluster 55433");
    }
    @AfterAll void close() throws Exception { api.close(); }
    @AfterEach void privacy(CapturedOutput output) { api.assertLogsOmitSecrets(output); }
    @Test void bengaliProfileAndAddressValuesRoundTripAndCanBeSearched() throws Exception {
        var admin=api.signedInAdmin(); var owner=api.registered(); String token=api.signIn(owner).accessToken();
        String name=api.track("বাংলাদেশের গ্রাহক"), recipient=api.track("বাংলাদেশের প্রাপক"), road=api.track("বাড়ি দশ সড়ক বিশ");
        var seed=api.newAddress(); var address=new AuthApi.Address(seed.label(),recipient,seed.mobile(),road,api.track("ঢাকা শহর বাংলাদেশ"));
        assertThat(api.putProfile(token,api.profileEdit(owner,0,name,api.track("1988-03-14"))).statusCode()).isEqualTo(200);
        assertThat(api.postAddress(token,AuthApi.addressBody(UUID.randomUUID(),address,false)).statusCode()).isEqualTo(201);
        var response=api.adminProfile(admin.token(),api.userId(owner)); assertThat(response.statusCode()).isEqualTo(200);
        assertThat(json(response)).containsOnlyKeys(DETAIL).containsEntry("fullName",name);
        assertThat(addresses(json(response))).singleElement().satisfies(item -> assertThat(item).containsOnlyKeys(ADDRESS)
                .containsEntry("recipientName",recipient).containsEntry("addressLine",road).containsEntry("city",address.city()));
        var search=api.profileSearch(admin.token(),Map.of("username",name)); assertThat(search.statusCode()).isEqualTo(200);
        assertThat(items(json(search))).isEmpty();
    }
}
