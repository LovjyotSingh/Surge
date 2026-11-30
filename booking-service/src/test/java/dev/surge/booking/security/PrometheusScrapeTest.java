package dev.surge.booking.security;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import dev.surge.booking.support.Identity;
import dev.surge.booking.support.IntegrationTest;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

/**
 * {@code /actuator/prometheus} is the one actuator hole: HTTP Basic for the scrape user, nothing else. The password is
 * the shared test configuration's ({@code surge.metrics.password}, see IntegrationTest).
 */
@IntegrationTest
class PrometheusScrapeTest {

    private static final String PROBLEM = "https://surge.dev/problems/";
    private static final String CHALLENGE = "Basic realm=\"metrics\"";

    @Autowired
    MockMvc mvc;

    private static String basic(String user, String password) {
        return "Basic " + Base64.getEncoder().encodeToString((user + ":" + password).getBytes(StandardCharsets.UTF_8));
    }

    private static String scrape() {
        return basic("prometheus", IntegrationTest.METRICS_PASSWORD);
    }

    @Test
    void noCredentialsIs401Problem() throws Exception {
        mvc.perform(get("/actuator/prometheus")).andExpect(status().isUnauthorized())
                .andExpect(header().string(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_PROBLEM_JSON_VALUE))
                .andExpect(jsonPath("$.type").value(PROBLEM + "unauthorized"))
                .andExpect(header().string(HttpHeaders.WWW_AUTHENTICATE, CHALLENGE))
                .andExpect(jsonPath("$.detail").value("Valid scrape credentials are required"))
                .andExpect(jsonPath("$.requestId").isNotEmpty())
                .andExpect(jsonPath("$.trace").doesNotExist());
    }

    @Test
    void wrongPasswordIs401() throws Exception {
        mvc.perform(get("/actuator/prometheus").header(HttpHeaders.AUTHORIZATION,
                basic("prometheus", IntegrationTest.METRICS_PASSWORD + "x"))).andExpect(status().isUnauthorized())
                .andExpect(header().string(HttpHeaders.WWW_AUTHENTICATE, CHALLENGE))
                .andExpect(jsonPath("$.detail").value("Valid scrape credentials are required"))
                .andExpect(jsonPath("$.requestId").isNotEmpty());
        mvc.perform(get("/actuator/prometheus").header(HttpHeaders.AUTHORIZATION,
                basic("someone", IntegrationTest.METRICS_PASSWORD))).andExpect(status().isUnauthorized());
    }

    @Test
    void scrapeUserGets200TextWithJvmMetrics() throws Exception {
        mvc.perform(get("/actuator/prometheus").header(HttpHeaders.AUTHORIZATION, scrape()))
                .andExpect(status().isOk())
                .andExpect(content().string(org.hamcrest.Matchers.containsString("jvm_memory_used_bytes")));
    }

    @Test
    void requestsAreExportedAsSloBuckets() throws Exception {
        // the Grafana p95 panel reads http_server_requests_seconds_bucket: common's HttpServerSloBuckets exports it
        mvc.perform(get("/api/bookings/events")); // any request is timed, even a refused one
        mvc.perform(get("/actuator/prometheus").header(HttpHeaders.AUTHORIZATION, scrape()))
                .andExpect(content().string(org.hamcrest.Matchers.containsString("http_server_requests_seconds_bucket{")))
                .andExpect(content().string(org.hamcrest.Matchers.containsString("le=\"0.25\"")));
    }

    @Test
    void scrapeUserIsForbiddenOnOtherActuatorPaths() throws Exception {
        mvc.perform(get("/actuator/env").header(HttpHeaders.AUTHORIZATION, scrape()))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.requestId").isNotEmpty());
        mvc.perform(get("/actuator/info").header(HttpHeaders.AUTHORIZATION, scrape()))
                .andExpect(status().isForbidden());
    }

    @Test
    void scrapeUserIsNotAnIdentityAnywhereElse() throws Exception {
        // Basic is read on /actuator only: on an API path it is ignored (no identity: 401), never a login
        mvc.perform(get("/api/bookings/events").header(HttpHeaders.AUTHORIZATION, scrape()))
                .andExpect(status().isUnauthorized());
        // and a service identity is no scrape user
        mvc.perform(get("/actuator/prometheus").with(Identity.admin())).andExpect(status().isForbidden());
    }

    @Test
    void anIdentityCarryingTheRoleMetricsIsNotTheScrapeUser() throws Exception {
        // a role name is not the scrape authentication: only HTTP Basic for the scrape user earns it
        mvc.perform(get("/actuator/prometheus").with(Identity.userWithRoles("u-m", "METRICS")))
                .andExpect(status().isForbidden());
        mvc.perform(get("/actuator/prometheus").with(Identity.userWithRoles("u-m", "USER", "METRICS", "ADMIN")))
                .andExpect(status().isForbidden());
    }

    @Test
    void otherPathsNeverChallengeForBasic() throws Exception {
        mvc.perform(get("/api/bookings/events")).andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.detail").value("A valid internal identity token is required"))
                .andExpect(result -> org.assertj.core.api.Assertions
                        .assertThat(result.getResponse().getHeader(HttpHeaders.WWW_AUTHENTICATE)).isNull());
        mvc.perform(get("/actuator/info")).andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.detail").value("A valid internal identity token is required"))
                .andExpect(result -> org.assertj.core.api.Assertions
                        .assertThat(result.getResponse().getHeader(HttpHeaders.WWW_AUTHENTICATE)).isNull());
    }

    @Test
    void healthStaysOpen() throws Exception {
        mvc.perform(get("/actuator/health")).andExpect(status().isOk());
    }
}
