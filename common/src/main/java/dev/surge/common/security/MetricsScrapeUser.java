package dev.surge.common.security;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import org.springframework.core.env.Environment;

/**
 * The single identity allowed to read {@code /actuator/prometheus} (HTTP Basic): user {@code surge.metrics.user} (env
 * {@code SURGE_METRICS_USER}, default {@value #DEFAULT_USER}) and password {@code surge.metrics.password} (env
 * {@code METRICS_PASSWORD}, a secret file). With no password configured it matches nothing, so the endpoint stays
 * denied to everyone. In {@code SURGE_ENV=prod} a configured password shorter than {@value #MIN_PASSWORD_LENGTH}
 * characters refuses startup; the message names the variable, never a value. It authenticates only; the authority it earns
 * ({@value #AUTHORITY}) is accepted on that one path and no other.
 */
public final class MetricsScrapeUser {

    /**
     * The authority only the scrape authentication carries. Role converters can only produce {@code ROLE_<A-Z_>}, so a
     * token can never carry it: a lower-case name with a colon is rejected as a role.
     */
    public static final String AUTHORITY = "metrics:scrape";
    public static final String DEFAULT_USER = "prometheus";
    static final int MIN_PASSWORD_LENGTH = 24;

    private final byte[] userDigest;
    private final byte[] passwordDigest;

    private MetricsScrapeUser(String user, String password) {
        this.userDigest = password == null ? null : sha256(user);
        this.passwordDigest = password == null ? null : sha256(password);
    }

    public static MetricsScrapeUser from(Environment environment) {
        String password = environment.getProperty("surge.metrics.password");
        String user = environment.getProperty("surge.metrics.user");
        if (user == null || user.isBlank()) {
            user = DEFAULT_USER;
        }
        if (password == null || password.isBlank()) {
            return new MetricsScrapeUser(user, null);
        }
        if (SurgeEnv.from(environment) == SurgeEnv.PROD && password.length() < MIN_PASSWORD_LENGTH) {
            throw new IllegalStateException("METRICS_PASSWORD must be at least " + MIN_PASSWORD_LENGTH
                    + " characters when SURGE_ENV=prod (docker/gen-secrets.sh writes a long one)");
        }
        return new MetricsScrapeUser(user, password);
    }

    /** Constant-time: both values are compared as SHA-256 digests, and a wrong user does not skip the password. */
    public boolean matches(String user, String password) {
        if (userDigest == null) {
            return false;
        }
        boolean userOk = MessageDigest.isEqual(userDigest, sha256(user == null ? "" : user));
        boolean passwordOk = MessageDigest.isEqual(passwordDigest, sha256(password == null ? "" : password));
        return userOk & passwordOk;
    }

    private static byte[] sha256(String value) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
