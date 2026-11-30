package bd.mediwish.web;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import java.nio.charset.StandardCharsets;
import static org.assertj.core.api.Assertions.assertThat;

/** The profile command shares the 16 KiB JSON guard, while a bodyless Bearer command is allowed. */
class ProfileBodyLimitTest {
    @Test
    void exactlyTheLimitPassesAndOneByteOverIsRejectedForTheProfileCommand() throws Exception {
        var filter = new AuthRequestBodyLimitFilter(SecurityConfiguration.BEARER_COMMAND_ROUTES, WebTestFixtures.apiErrors());
        for (String[] route : new String[][]{{"PUT", "/api/user/me/profile"}}) {
            for (int size : new int[]{16 * 1024, 16 * 1024 + 1}) {
                var request = new MockHttpServletRequest(route[0], route[1]);
                request.setContentType("application/json");
                request.setContent(("{}" + " ".repeat(size - 2)).getBytes(StandardCharsets.UTF_8));
                var response = new MockHttpServletResponse();
                var chain = new MockFilterChain();
                filter.doFilter(request, response, chain);
                if (size == 16 * 1024) {
                    assertThat(chain.getRequest().getInputStream().readAllBytes()).hasSize(size);
                } else {
                    assertThat(chain.getRequest()).isNull();
                    assertThat(response.getStatus()).isEqualTo(400);
                    assertThat(response.getContentAsString()).contains("INVALID_REQUEST");
                }
            }
        }
    }

    @Test
    void bodylessDeletePassesWithoutAContentType() throws Exception {
        var request = new MockHttpServletRequest("DELETE", "/api/user/me/addresses/4c1f6f1e-6f3c-4a9e-9d62-0b8f7f3b2a11");
        var chain = new MockFilterChain();
        new AuthRequestBodyLimitFilter(SecurityConfiguration.BEARER_COMMAND_ROUTES, WebTestFixtures.apiErrors())
                .doFilter(request, new MockHttpServletResponse(), chain);
        assertThat(chain.getRequest()).isSameAs(request);
    }
}
