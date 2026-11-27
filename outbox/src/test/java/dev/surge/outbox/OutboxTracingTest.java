package dev.surge.outbox;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import io.micrometer.tracing.Span;
import io.micrometer.tracing.Tracer;
import io.micrometer.tracing.otel.bridge.OtelCurrentTraceContext;
import io.micrometer.tracing.otel.bridge.OtelPropagator;
import io.micrometer.tracing.otel.bridge.OtelTracer;
import io.micrometer.tracing.propagation.Propagator;
import io.opentelemetry.api.trace.propagation.W3CTraceContextPropagator;
import io.opentelemetry.context.propagation.ContextPropagators;
import io.opentelemetry.sdk.OpenTelemetrySdk;
import io.opentelemetry.sdk.testing.exporter.InMemorySpanExporter;
import io.opentelemetry.sdk.trace.SdkTracerProvider;
import io.opentelemetry.sdk.trace.export.SimpleSpanProcessor;
import java.time.Clock;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;

/** The outbox keeps the trace of the request that wrote a row, using a real OpenTelemetry-backed tracer. */
class OutboxTracingTest {

    private static final String WRITER_TRACE_ID = "4bf92f3577b34da6a3ce929d0e0e4736";
    private static final String WRITER_TRACEPARENT = "00-" + WRITER_TRACE_ID + "-00f067aa0ba902b7-01";

    private final InMemorySpanExporter exporter = InMemorySpanExporter.create();
    private final AtomicReference<RuntimeException> publishFailure = new AtomicReference<>();
    private Tracer tracer;
    private Propagator propagator;
    private OutboxRepository repository;
    private final AtomicReference<String> publishedTraceParent = new AtomicReference<>();
    private final AtomicReference<String> publishedTraceId = new AtomicReference<>();
    private OutboxRelay relay;
    private ListAppender<ILoggingEvent> logs;
    private Logger traceLogger;

    @BeforeEach
    void setUp() {
        OpenTelemetrySdk otel = OpenTelemetrySdk.builder()
                .setTracerProvider(SdkTracerProvider.builder()
                        .addSpanProcessor(SimpleSpanProcessor.create(exporter)).build())
                .setPropagators(ContextPropagators.create(W3CTraceContextPropagator.getInstance()))
                .build();
        io.opentelemetry.api.trace.Tracer otelTracer = otel.getTracer("test");
        tracer = new OtelTracer(otelTracer, new OtelCurrentTraceContext(), event -> { });
        propagator = new OtelPropagator(otel.getPropagators(), otelTracer);

        repository = mock(OutboxRepository.class);
        // What the Kafka observation does: inject whatever span is current when the record is sent.
        OutboxPublisher publisher = message -> {
            if (publishFailure.get() != null) {
                throw publishFailure.get();
            }
            Map<String, String> headers = new HashMap<>();
            Span current = tracer.currentSpan();
            publishedTraceId.set(current == null ? null : current.context().traceId());
            if (current != null) {
                propagator.inject(current.context(), headers, Map::put);
            }
            publishedTraceParent.set(headers.get("traceparent"));
        };
        relay = new OutboxRelay(repository, publisher, Clock.systemUTC(), new SimpleMeterRegistry(), 10,
                new OutboxTraceContext(tracer, propagator));

        traceLogger = (Logger) LoggerFactory.getLogger(OutboxTraceContext.class);
        logs = new ListAppender<>();
        logs.start();
        traceLogger.addAppender(logs);
    }

    @AfterEach
    void tearDown() {
        traceLogger.detachAppender(logs);
    }

    private OutboxMessage row(String traceParent) {
        OutboxMessage message = new OutboxMessage("agg-1", "T", "kafka:t", "{}", Instant.now());
        message.setTraceParent(traceParent);
        when(repository.lockUnpublished(anyInt())).thenReturn(List.of(message));
        return message;
    }

    @Test
    void theWriterStoresTheCurrentSpansTraceParent() {
        OutboxWriter writer = new OutboxWriter(repository, new OutboxTraceContext(tracer, propagator));
        when(repository.save(org.mockito.ArgumentMatchers.any(OutboxMessage.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));
        Span request = tracer.nextSpan().name("request").start();
        OutboxMessage saved;
        try (Tracer.SpanInScope ignored = tracer.withSpan(request)) {
            saved = writer.save(new OutboxMessage("agg-1", "T", "kafka:t", "{}", Instant.now()));
        } finally {
            request.end();
        }

        assertThat(saved.getTraceParent())
                .matches("00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}")
                .contains(request.context().traceId())
                .contains(request.context().spanId());
    }

    @Test
    void theWriterStoresNothingWithoutACurrentSpan() {
        OutboxWriter writer = new OutboxWriter(repository, new OutboxTraceContext(tracer, propagator));
        when(repository.save(org.mockito.ArgumentMatchers.any(OutboxMessage.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));

        assertThat(writer.save(new OutboxMessage("agg-1", "T", "kafka:t", "{}", Instant.now())).getTraceParent())
                .isNull();
    }

    @Test
    void aRelayedEventContinuesTheWritersTrace() {
        OutboxMessage message = row(WRITER_TRACEPARENT);

        assertThat(relay.relayBatch()).isEqualTo(1);

        assertThat(publishedTraceId.get()).isEqualTo(WRITER_TRACE_ID);
        assertThat(publishedTraceParent.get()).startsWith("00-" + WRITER_TRACE_ID + "-").isNotEqualTo(WRITER_TRACEPARENT);
        assertThat(message.getPublishedAt()).isNotNull();
        assertThat(tracer.currentSpan()).isNull();
    }

    @Test
    void aRowWithoutTraceParentStillPublishes() {
        OutboxMessage message = row(null);

        assertThat(relay.relayBatch()).isEqualTo(1);

        assertThat(publishedTraceId.get()).matches("[0-9a-f]{32}").isNotEqualTo(WRITER_TRACE_ID);
        assertThat(message.getPublishedAt()).isNotNull();
        assertThat(logs.list).isEmpty();
    }

    @Test
    void aMalformedTraceParentIsIgnored() {
        String malformed = "not-a-traceparent-SECRET";
        OutboxMessage message = row(malformed);

        assertThat(relay.relayBatch()).isEqualTo(1);

        assertThat(publishedTraceId.get()).matches("[0-9a-f]{32}");
        assertThat(message.getPublishedAt()).isNotNull();
        assertThat(logs.list).hasSize(1).allSatisfy(event -> {
            assertThat(event.getLevel()).isEqualTo(Level.WARN);
            assertThat(event.getFormattedMessage()).doesNotContain(malformed).doesNotContain("SECRET");
        });
    }

    @Test
    void withoutATracerTheRelayPublishesAsBefore() {
        OutboxMessage message = row(WRITER_TRACEPARENT);
        OutboxRelay plain = new OutboxRelay(repository, m -> publishedTraceId.set("published"), Clock.systemUTC(),
                new SimpleMeterRegistry(), 10, new OutboxTraceContext(null, null));

        assertThat(plain.relayBatch()).isEqualTo(1);

        assertThat(publishedTraceId.get()).isEqualTo("published");
        assertThat(message.getPublishedAt()).isNotNull();
    }

    @Test
    void aFailedPublishLeavesNoScopeBehindAndTheRowUnpublished() {
        OutboxMessage message = row(WRITER_TRACEPARENT);
        publishFailure.set(new IllegalStateException("broker down"));

        assertThat(relay.relayBatch()).isZero();

        assertThat(tracer.currentSpan()).isNull();
        assertThat(message.getPublishedAt()).isNull();
    }

    @Test
    void aFailedPublishIsRecordedOnTheSpan() {
        row(WRITER_TRACEPARENT);
        publishFailure.set(new IllegalStateException("broker down"));

        relay.relayBatch();

        assertThat(exporter.getFinishedSpanItems()).singleElement().satisfies(span -> {
            assertThat(span.getName()).isEqualTo("outbox publish");
            assertThat(span.getStatus().getStatusCode()).isEqualTo(io.opentelemetry.api.trace.StatusCode.ERROR);
        });
    }
}
