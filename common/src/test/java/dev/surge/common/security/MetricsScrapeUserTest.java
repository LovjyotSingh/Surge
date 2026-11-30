package dev.surge.common.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.GrantedAuthority;

/** The one credential Prometheus scrapes with: constant-time compare, nothing configured matches nothing. */
class MetricsScrapeUserTest {

    private static final String PASSWORD = "scrape-password-of-24-plus-chars";

    private static MockEnvironment env(String password) {
        MockEnvironment env = new MockEnvironment();
        if (password != null) {
            env.setProperty("surge.metrics.password", password);
        }
        return env;
    }

    @Test
    void rightUserAndPasswordMatch() {
        MetricsScrapeUser user = MetricsScrapeUser.from(env(PASSWORD));
        assertThat(user.matches("prometheus", PASSWORD)).isTrue();
        MockEnvironment custom = env(PASSWORD).withProperty("surge.metrics.user", "scraper");
        assertThat(MetricsScrapeUser.from(custom).matches("scraper", PASSWORD)).isTrue();
    }

    @Test
    void wrongPasswordDoesNotMatch() {
        MetricsScrapeUser user = MetricsScrapeUser.from(env(PASSWORD));
        assertThat(user.matches("prometheus", PASSWORD + "x")).isFalse();
        assertThat(user.matches("prometheus", "")).isFalse();
        assertThat(user.matches("prometheus", null)).isFalse();
        assertThat(user.matches("someone-else", PASSWORD)).isFalse();
        assertThat(user.matches(null, PASSWORD)).isFalse();
    }

    @Test
    void authenticateGrantsTheScrapeAuthorityOnlyAndKeepsNoCredential() {
        Authentication scrape = MetricsScrapeUser.from(env(PASSWORD)).authenticate("prometheus", PASSWORD);
        assertThat(scrape.isAuthenticated()).isTrue();
        assertThat(scrape.getName()).isEqualTo("prometheus");
        assertThat(scrape.getCredentials()).isNull();
        assertThat(scrape.getAuthorities()).extracting(GrantedAuthority::getAuthority)
                .containsExactly(MetricsScrapeUser.AUTHORITY);
    }

    @Test
    void authenticateRefusesAnythingElse() {
        MetricsScrapeUser user = MetricsScrapeUser.from(env(PASSWORD));
        assertThatThrownBy(() -> user.authenticate("prometheus", PASSWORD + "x"))
                .isInstanceOf(BadCredentialsException.class).hasMessageNotContaining(PASSWORD);
        assertThatThrownBy(() -> user.authenticate("someone-else", PASSWORD)).isInstanceOf(BadCredentialsException.class);
        assertThatThrownBy(() -> user.authenticate(null, null)).isInstanceOf(BadCredentialsException.class);
        assertThatThrownBy(() -> MetricsScrapeUser.from(env(null)).authenticate("prometheus", ""))
                .isInstanceOf(BadCredentialsException.class);
    }

    @Test
    void thePathAndItsChallengeAreDefinedHereOnce() {
        // both security chains (common's servlet one, the gateway's reactive one) and both problem handlers use these
        assertThat(MetricsScrapeUser.PATH).isEqualTo("/actuator/prometheus");
        assertThat(MetricsScrapeUser.CHALLENGE).isEqualTo("Basic realm=\"metrics\"");
    }

    @Test
    void theAuthorityCanNeverComeFromARoleClaim() {
        // role converters produce ROLE_<A-Z_>; this name has no such form, so no token can carry it
        assertThat(MetricsScrapeUser.AUTHORITY).doesNotStartWith("ROLE_").doesNotMatch("^[A-Z][A-Z_]{0,31}$");
        assertThat("ROLE_" + MetricsScrapeUser.AUTHORITY).doesNotMatch("^ROLE_[A-Z][A-Z_]{0,31}$");
    }

    @Test
    void noPasswordConfiguredMatchesNothing() {
        for (String unset : new String[] {null, "", "   "}) {
            MetricsScrapeUser user = MetricsScrapeUser.from(env(unset));
            assertThat(user.matches("prometheus", "")).isFalse();
            assertThat(user.matches("prometheus", "anything")).isFalse();
            assertThat(user.matches("", "")).isFalse();
            assertThat(user.matches(null, null)).isFalse();
        }
    }

    @Test
    void shortPasswordRefusedInProd() {
        MockEnvironment prod = env("short-secret-value").withProperty("surge.env", "prod");
        assertThatThrownBy(() -> MetricsScrapeUser.from(prod))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("METRICS_PASSWORD")
                .hasMessageContaining("24")
                .hasMessageNotContaining("short-secret-value");
        // exactly 24 is fine in prod; and in dev a short one is allowed (tests, local runs)
        assertThatCode(() -> MetricsScrapeUser.from(env("x".repeat(24)).withProperty("surge.env", "prod")))
                .doesNotThrowAnyException();
        assertThatCode(() -> MetricsScrapeUser.from(env("short"))).doesNotThrowAnyException();
        // prod with nothing configured starts: the endpoint is simply denied
        assertThatCode(() -> MetricsScrapeUser.from(env(null).withProperty("surge.env", "prod")))
                .doesNotThrowAnyException();
    }
}
