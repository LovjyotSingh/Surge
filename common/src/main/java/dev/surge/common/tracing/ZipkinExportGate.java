package dev.surge.common.tracing;

import java.util.Map;
import org.springframework.boot.EnvironmentPostProcessor;
import org.springframework.boot.SpringApplication;
import org.springframework.core.Ordered;
import org.springframework.core.env.ConfigurableEnvironment;
import org.springframework.core.env.MapPropertySource;

/**
 * Spans go to Zipkin only when an endpoint is configured. Every service sets
 * {@code management.tracing.export.zipkin.endpoint: ${SURGE_ZIPKIN_ENDPOINT:}}, and a blank (or missing) endpoint would
 * leave Boot's Zipkin exporter on, failing every few seconds against no URL (or Boot's default
 * {@code localhost:9411}). So a blank endpoint adds {@code management.tracing.export.zipkin.enabled=false}, as the
 * LOWEST-precedence source: an explicit {@code enabled} anywhere still wins. Tracing itself stays on: spans, the
 * {@code traceparent} of outgoing calls and the {@code traceId}/{@code spanId} of log lines do not depend on Zipkin.
 * Registered in {@code META-INF/spring.factories} for every application with {@code common}; it runs after the config
 * data (config server included) has been loaded.
 */
public class ZipkinExportGate implements EnvironmentPostProcessor, Ordered {

    static final String SOURCE = "surgeZipkinExportGate";
    static final String ENDPOINT = "management.tracing.export.zipkin.endpoint";
    static final String ENABLED = "management.tracing.export.zipkin.enabled";

    @Override
    public void postProcessEnvironment(ConfigurableEnvironment environment, SpringApplication application) {
        String endpoint = environment.getProperty(ENDPOINT);
        if (environment.containsProperty(ENABLED) || (endpoint != null && !endpoint.isBlank())) {
            return;
        }
        environment.getPropertySources().addLast(new MapPropertySource(SOURCE, Map.of(ENABLED, "false")));
    }

    /** After {@code ConfigDataEnvironmentPostProcessor}, so the endpoint from every config source is seen. */
    @Override
    public int getOrder() {
        return Ordered.LOWEST_PRECEDENCE;
    }
}
