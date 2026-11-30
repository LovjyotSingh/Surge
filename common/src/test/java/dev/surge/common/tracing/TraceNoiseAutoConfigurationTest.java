package dev.surge.common.tracing;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import io.micrometer.observation.Observation;
import io.micrometer.observation.ObservationPredicate;
import io.micrometer.observation.ObservationRegistry;
import io.micrometer.tracing.exporter.FinishedSpan;
import io.micrometer.tracing.exporter.SpanExportingPredicate;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.autoconfigure.AutoConfigurations;
import org.springframework.boot.test.context.FilteredClassLoader;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

/** Spring Security and scheduler observations are skipped; everything else, Kafka and RabbitMQ included, is kept. */
class TraceNoiseAutoConfigurationTest {

    private final ApplicationContextRunner runner = new ApplicationContextRunner()
            .withConfiguration(AutoConfigurations.of(TraceNoiseAutoConfiguration.class));
    private final ObservationPredicate predicate = new TraceNoiseAutoConfiguration().skipFrameworkObservations();
    private final SpanExportingPredicate export = new TraceNoiseAutoConfiguration.ExportFilter()
            .skipParentlessRedisSpans();

    private static ObservationRegistry registry(ObservationPredicate predicate) {
        ObservationRegistry registry = ObservationRegistry.create();
        registry.observationConfig().observationHandler(context -> true).observationPredicate(predicate);
        return registry;
    }

    private static FinishedSpan span(String parentId, Map<String, String> tags) {
        FinishedSpan span = mock(FinishedSpan.class);
        when(span.getParentId()).thenReturn(parentId);
        when(span.getTags()).thenReturn(tags);
        return span;
    }

    @ParameterizedTest
    @ValueSource(strings = {"spring.security.filterchains", "spring.security.http.secured.requests",
            "spring.security.authentications", "spring.security.authorizations", "tasks.scheduled.execution"})
    void frameworkObservationsAreSkipped(String name) {
        assertThat(predicate.test(name, new Observation.Context())).isFalse();
        assertThat(Observation.createNotStarted(name, registry(predicate)).isNoop()).isTrue();
    }

    @ParameterizedTest
    @ValueSource(strings = {"http.server.requests", "http.client.requests", "spring.kafka.template",
            "spring.kafka.listener", "spring.rabbit.template", "spring.rabbit.listener", "lettuce",
            "tasks.scheduled.execution.other", "spring.securityx"})
    void everythingElseIsObserved(String name) {
        assertThat(predicate.test(name, new Observation.Context())).isTrue();
        assertThat(Observation.createNotStarted(name, registry(predicate)).isNoop()).isFalse();
    }

    @Test
    void aRedisSpanWithoutAParentIsNotExported() {
        Map<String, String> redis = Map.of("db.system", "redis", "db.operation", "zrangebyscore");
        assertThat(export.isExportable(span("0000000000000000", redis))).isFalse();
        assertThat(export.isExportable(span("", redis))).isFalse();
        assertThat(export.isExportable(span(null, redis))).isFalse();
    }

    @Test
    void aRedisSpanUnderARequestAndEveryOtherRootSpanAreExported() {
        assertThat(export.isExportable(span("48f07567935d1a2b", Map.of("db.system", "redis")))).isTrue();
        assertThat(export.isExportable(span("0000000000000000", Map.of("http.url", "/api/bookings/orders"))))
                .isTrue();
        assertThat(export.isExportable(span("0000000000000000", Map.of("messaging.system", "kafka")))).isTrue();
    }

    @Test
    void bothFiltersAreBeans() {
        runner.run(context -> {
            assertThat(context).hasSingleBean(ObservationPredicate.class);
            assertThat(context).hasSingleBean(SpanExportingPredicate.class);
        });
    }

    @Test
    void withoutMicrometerTracingOnlyTheObservationFilterIsABean() {
        runner.withClassLoader(new FilteredClassLoader(SpanExportingPredicate.class)).run(context -> {
            assertThat(context).hasSingleBean(ObservationPredicate.class);
            assertThat(context).doesNotHaveBean(SpanExportingPredicate.class);
        });
    }
}
