package dev.surge.gateway.security;

import static org.assertj.core.api.Assertions.assertThat;

import dev.surge.gateway.support.GatewayTestBase;
import dev.surge.gateway.support.IntegrationTest;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;

/**
 * {@code /actuator/prometheus} is the one actuator hole: HTTP Basic for the scrape user, nothing else. The password is
 * the shared test configuration's ({@code surge.metrics.password}, see IntegrationTest).
 */
class PrometheusScrapeTest extends GatewayTestBase {

    private static final String PROBLEM = "https://surge.dev/problems/";
    private static final String CHALLENGE = "Basic realm=\"metrics\"";

    private static String basic(String user, String password) {
        return "Basic " + Base64.getEncoder().encodeToString((user + ":" + password).getBytes(StandardCharsets.UTF_8));
    }

    private static String scrape() {
        return basic("prometheus", IntegrationTest.METRICS_PASSWORD);
    }

    @Test
    void noCredentialsIs401Problem() {
        client.get().uri("/actuator/prometheus").exchange().expectStatus().isUnauthorized()
                .expectHeader().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON)
                .expectHeader().valueEquals(HttpHeaders.WWW_AUTHENTICATE, CHALLENGE)
                .expectBody().jsonPath("$.type").isEqualTo(PROBLEM + "unauthorized")
                .jsonPath("$.detail").isEqualTo("Valid scrape credentials are required")
                .jsonPath("$.requestId").isNotEmpty()
                .jsonPath("$.trace").doesNotExist();
    }

    @Test
    void wrongPasswordIs401() {
        client.get().uri("/actuator/prometheus")
                .header(HttpHeaders.AUTHORIZATION, basic("prometheus", IntegrationTest.METRICS_PASSWORD + "x"))
                .exchange().expectStatus().isUnauthorized()
                .expectHeader().valueEquals(HttpHeaders.WWW_AUTHENTICATE, CHALLENGE)
                .expectBody().jsonPath("$.detail").isEqualTo("Valid scrape credentials are required")
                .jsonPath("$.requestId").isNotEmpty();
        client.get().uri("/actuator/prometheus")
                .header(HttpHeaders.AUTHORIZATION, basic("someone", IntegrationTest.METRICS_PASSWORD))
                .exchange().expectStatus().isUnauthorized();
    }

    @Test
    void scrapeUserGets200TextWithJvmMetrics() {
        String body = client.get().uri("/actuator/prometheus").header(HttpHeaders.AUTHORIZATION, scrape())
                .exchange().expectStatus().isOk().expectBody(String.class).returnResult().getResponseBody();
        assertThat(body).contains("jvm_memory_used_bytes");
    }

    @Test
    void requestsAreExportedAsSloBuckets() {
        // the Grafana p95 panel reads http_server_requests_seconds_bucket: common's HttpServerSloBuckets exports it
        client.get().uri("/actuator/health").exchange();
        String body = client.get().uri("/actuator/prometheus").header(HttpHeaders.AUTHORIZATION, scrape())
                .exchange().expectStatus().isOk().expectBody(String.class).returnResult().getResponseBody();
        assertThat(body).contains("http_server_requests_seconds_bucket{").contains("le=\"0.25\"");
    }

    @Test
    void scrapeUserIsForbiddenOnOtherActuatorPaths() {
        client.get().uri("/actuator/env").header(HttpHeaders.AUTHORIZATION, scrape()).exchange()
                .expectStatus().isForbidden().expectBody().jsonPath("$.requestId").isNotEmpty();
        client.get().uri("/actuator/info").header(HttpHeaders.AUTHORIZATION, scrape()).exchange()
                .expectStatus().isForbidden();
    }

    @Test
    void scrapeUserIsNotAnIdentityAnywhereElse() throws Exception {
        // Basic is read on /actuator only: on an API path it is no login
        client.post().uri("/api/bookings/holds").header(HttpHeaders.AUTHORIZATION, scrape()).bodyValue("{}")
                .exchange().expectStatus().isUnauthorized();
        assertThat(BOOKING.sawNothing()).isTrue();
        // and a user token is no scrape user (an ADMIN one included)
        client.get().uri("/actuator/prometheus")
                .header(HttpHeaders.AUTHORIZATION, bearer(adminToken("u-admin"))).exchange()
                .expectStatus().isForbidden();
    }

    @Test
    void aUserTokenCarryingTheRoleMetricsIsNotTheScrapeUser() {
        // a role name is not the scrape authentication: only HTTP Basic for the scrape user earns it
        client.get().uri("/actuator/prometheus")
                .header(HttpHeaders.AUTHORIZATION, bearer(tokenWithRoles("u-m", java.util.List.of("METRICS"))))
                .exchange().expectStatus().isForbidden();
        client.get().uri("/actuator/prometheus")
                .header(HttpHeaders.AUTHORIZATION, bearer(tokenWithRoles("u-m", java.util.List.of("USER", "METRICS"))))
                .exchange().expectStatus().isForbidden();
    }

    @Test
    void otherPathsKeepTheBearerChallenge() {
        for (String path : new String[] {"/api/bookings/holds", "/actuator/info"}) {
            client.get().uri(path).exchange().expectStatus().isUnauthorized()
                    .expectHeader().valueEquals(HttpHeaders.WWW_AUTHENTICATE, "Bearer")
                    .expectBody().jsonPath("$.detail").isEqualTo("A valid bearer token is required");
        }
    }

    @Test
    void healthStaysOpen() {
        client.get().uri("/actuator/health").exchange().expectStatus().isOk();
    }
}
