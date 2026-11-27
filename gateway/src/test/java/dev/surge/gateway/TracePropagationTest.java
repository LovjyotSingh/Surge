package dev.surge.gateway;

import static org.assertj.core.api.Assertions.assertThat;

import dev.surge.gateway.support.GatewayTestBase;
import dev.surge.gateway.support.RecordedSpans;
import io.micrometer.core.instrument.MeterRegistry;
import io.opentelemetry.api.common.AttributeKey;
import io.opentelemetry.api.trace.SpanKind;
import io.opentelemetry.exporter.zipkin.ZipkinSpanExporter;
import io.opentelemetry.sdk.trace.data.SpanData;
import io.opentelemetry.sdk.trace.export.SpanExporter;
import java.time.Duration;
import java.util.HexFormat;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import mockwebserver3.RecordedRequest;
import org.junit.jupiter.api.Test;
import org.slf4j.MDC;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.env.Environment;
import org.springframework.mock.http.server.reactive.MockServerHttpRequest;
import org.springframework.mock.web.server.MockServerWebExchange;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

/**
 * W3C trace context through the gateway: every routed request leaves with a {@code traceparent} of the gateway's own
 * trace (or of the caller's, when it sent one), and the request ID is a tag on the gateway's span and in the MDC.
 */
class TracePropagationTest extends GatewayTestBase {

    /** version-traceId-parentId-flags, lower-case hex (W3C Trace Context). */
    private static final Pattern TRACEPARENT = Pattern.compile("00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})");

    @Autowired
    private RecordedSpans spans;

    @Autowired
    private MeterRegistry meters;

    @Autowired
    private RequestIdFilter requestIds;

    @Autowired
    private ObjectProvider<SpanExporter> exporters;

    @Autowired
    private Environment environment;

    /** The one traceparent the service received, checked for W3C form: [traceId, parentId]. */
    private static String[] traceparentOf(RecordedRequest seen) {
        assertThat(seen).as("the downstream service received the request").isNotNull();
        assertThat(seen.getHeaders().values("traceparent")).as("traceparent headers").hasSize(1);
        Matcher m = TRACEPARENT.matcher(seen.getHeaders().get("traceparent"));
        assertThat(m.matches()).as("W3C traceparent: " + seen.getHeaders().get("traceparent")).isTrue();
        return new String[] {m.group(1), m.group(2)};
    }

    private SpanData serverSpanOf(String traceId) {
        return spans.await("the gateway's server span of trace " + traceId,
                s -> s.getKind() == SpanKind.SERVER && s.getTraceId().equals(traceId));
    }

    /**
     * The gateway's test context leaves {@code SURGE_ZIPKIN_ENDPOINT} unset, as a stack without the observability
     * overlay does: common's {@code ZipkinExportGate} has switched the Zipkin export off after the config data was
     * loaded, so there is no exporter to fail. Tracing itself still works (the other tests here).
     */
    @Test
    void aBlankZipkinEndpointMeansNoExporter() {
        assertThat(exporters.stream()).noneMatch(ZipkinSpanExporter.class::isInstance);
        assertThat(environment.getProperty("management.tracing.export.zipkin.endpoint")).isEmpty();
        assertThat(environment.getProperty("management.tracing.export.zipkin.enabled")).isEqualTo("false");
    }

    @Test
    void aRoutedRequestCarriesTraceparent() throws Exception {
        client.get().uri("/api/catalog/events").exchange().expectStatus().isOk();

        RecordedRequest seen = CATALOG.next();
        String[] traceparent = traceparentOf(seen);
        String traceId = traceparent[0];
        String parentId = traceparent[1];

        SpanData server = serverSpanOf(traceId);
        assertThat(server.getParentSpanContext().isValid()).as("the gateway started this trace").isFalse();
        // the parent the service sees is a span the gateway made for the call (not a made-up id)
        SpanData outgoing = spans.await("the gateway span " + parentId, s -> s.getSpanId().equals(parentId));
        assertThat(outgoing.getTraceId()).isEqualTo(traceId);
        assertThat(outgoing.getSpanId()).isNotEqualTo(server.getSpanId());
        // tracing leaves the signed identity alone: still exactly one valid token for the target
        assertThat(identityFor(seen, "catalog-service").isAnonymous()).isTrue();
    }

    @Test
    void anIncomingTraceparentIsContinued() throws Exception {
        HexFormat hex = HexFormat.of();
        String callerTrace = hex.formatHex(randomBytes(16));
        String callerSpan = hex.formatHex(randomBytes(8));

        client.get().uri("/api/catalog/events").header("traceparent", "00-" + callerTrace + "-" + callerSpan + "-01")
                .exchange().expectStatus().isOk();

        String[] traceparent = traceparentOf(CATALOG.next());
        assertThat(traceparent[0]).as("the caller's trace ID").isEqualTo(callerTrace);
        assertThat(traceparent[1]).as("the gateway's own span, not the caller's").isNotEqualTo(callerSpan);
        assertThat(serverSpanOf(callerTrace).getParentSpanId()).isEqualTo(callerSpan);
    }

    @Test
    void requestIdIsTaggedOnTheSpan() throws Exception {
        String requestId = "rid-trace-" + UUID.randomUUID();
        client.get().uri("/api/catalog/events").header("X-Request-Id", requestId).exchange().expectStatus().isOk();

        SpanData server = serverSpanOf(traceparentOf(CATALOG.next())[0]);
        assertThat(server.getAttributes().get(AttributeKey.stringKey("request.id"))).isEqualTo(requestId);
        // a span tag only: as a metric tag it would make one time series per request
        assertThat(meters.find("http.server.requests").timers()).isNotEmpty()
                .allSatisfy(timer -> assertThat(timer.getId().getTag("request.id")).isNull());
    }

    /**
     * The request ID reaches the MDC on whatever thread the request continues (automatic Reactor context propagation),
     * so every gateway log line carries it.
     */
    @Test
    void theRequestIdFollowsTheRequestAcrossThreadsInTheMdc() {
        MockServerWebExchange exchange = MockServerWebExchange.from(
                MockServerHttpRequest.get("/api/catalog/events").header("X-Request-Id", "rid-mdc-1"));
        AtomicReference<String> seen = new AtomicReference<>();

        requestIds.filter(exchange, routed -> Mono.just("hop").publishOn(Schedulers.boundedElastic())
                .doOnNext(hop -> seen.set(String.valueOf(MDC.get("requestId")))).then())
                .block(Duration.ofSeconds(5));

        assertThat(seen.get()).isEqualTo("rid-mdc-1");
    }

    private static byte[] randomBytes(int length) {
        byte[] bytes = new byte[length];
        ThreadLocalRandom.current().nextBytes(bytes);
        bytes[0] |= 1; // never all zeros, which W3C treats as invalid
        return bytes;
    }
}
