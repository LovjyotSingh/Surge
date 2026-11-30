package dev.surge.common.tracing;

import io.micrometer.observation.ObservationPredicate;
import io.micrometer.tracing.exporter.FinishedSpan;
import io.micrometer.tracing.exporter.SpanExportingPredicate;
import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.boot.autoconfigure.condition.ConditionalOnClass;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Keeps framework plumbing out of the traces, for every service with {@code common}.
 *
 * <ul>
 *   <li>{@link #skipFrameworkObservations()}: no observation for Spring Security's filter chain, authentication and
 *       authorization ({@code spring.security.*}, half the spans of a checkout) or for a {@code @Scheduled} run
 *       ({@code tasks.scheduled.execution}, a new root trace every second). The pattern Spring Security documents for
 *       turning its observations off. Their {@code spring_security_*} and {@code tasks_scheduled_*} meters go too.
 *       HTTP server and client, Kafka, RabbitMQ and Redis observations are untouched, and so is the outbox relay's
 *       publish span, which the relay starts itself from the row's stored trace context.</li>
 *   <li>{@link ExportFilter#skipParentlessRedisSpans()}: a Redis command with no parent span is never exported.
 *       Without the scheduler's span, the Redis calls a scheduled run makes (the hold sweeper's, every second) would
 *       each become a root trace of one span, as the connection's own handshake commands already were. A Redis span
 *       under a request is exported as before.</li>
 * </ul>
 */
@AutoConfiguration
@ConditionalOnClass(ObservationPredicate.class)
public class TraceNoiseAutoConfiguration {

    static final String SPRING_SECURITY_PREFIX = "spring.security.";
    static final String SCHEDULED_TASK = "tasks.scheduled.execution";

    @Bean
    ObservationPredicate skipFrameworkObservations() {
        return (name, context) -> !name.startsWith(SPRING_SECURITY_PREFIX) && !name.equals(SCHEDULED_TASK);
    }

    @Configuration(proxyBeanMethods = false)
    @ConditionalOnClass(SpanExportingPredicate.class)
    static class ExportFilter {

        @Bean
        SpanExportingPredicate skipParentlessRedisSpans() {
            return span -> !(isRoot(span) && "redis".equals(span.getTags().get("db.system")));
        }

        /** OpenTelemetry reports a missing parent as sixteen zeros; other bridges as null or empty. */
        private static boolean isRoot(FinishedSpan span) {
            String parent = span.getParentId();
            return parent == null || parent.isEmpty() || parent.chars().allMatch(c -> c == '0');
        }
    }
}
