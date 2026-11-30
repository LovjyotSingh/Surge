package dev.surge.common.metrics;

import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.boot.autoconfigure.condition.ConditionalOnClass;
import org.springframework.context.annotation.Bean;

/**
 * The one place that gives {@code http.server.requests} its SLO buckets, for every service with {@code common}
 * (servlet and reactive: no web-application condition). Applied wherever Micrometer is on the classpath; Boot adds
 * every {@code MeterFilter} bean to the registries.
 */
@AutoConfiguration
@ConditionalOnClass(MeterRegistry.class)
public class HttpServerSloAutoConfiguration {

    @Bean
    HttpServerSloBuckets httpServerSloBuckets() {
        return new HttpServerSloBuckets();
    }
}
