package dev.surge.common.logging;

import static org.assertj.core.api.Assertions.assertThat;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.Appender;
import io.micrometer.tracing.Span;
import io.micrometer.tracing.Tracer;
import io.micrometer.tracing.otel.bridge.OtelCurrentTraceContext;
import io.micrometer.tracing.otel.bridge.OtelTracer;
import io.opentelemetry.sdk.OpenTelemetrySdk;
import io.opentelemetry.sdk.trace.SdkTracerProvider;
import io.opentelemetry.sdk.trace.samplers.Sampler;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.boot.autoconfigure.AutoConfigurations;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** JSON log lines go to Logstash only when a destination is set, and a dead Logstash never slows a logging call. */
class LogstashShippingTest {

    private static final org.slf4j.Logger LOG = LoggerFactory.getLogger(LogstashShippingTest.class);
    private static final JsonMapper JSON = JsonMapper.builder().build();

    private final ApplicationContextRunner runner = new ApplicationContextRunner()
            .withConfiguration(AutoConfigurations.of(LogstashShipping.class))
            .withPropertyValues("spring.application.name=ticket-service");

    private static Logger root() {
        return (Logger) LoggerFactory.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME);
    }

    private static Appender<ILoggingEvent> shipper() {
        return root().getAppender(LogstashShipping.APPENDER_NAME);
    }

    @Test
    void noDestinationMeansNoAppender() {
        runner.run(context -> assertThat(shipper()).isNull());
        runner.withPropertyValues("surge.logging.logstash.destination=").run(context -> assertThat(shipper()).isNull());
    }

    @Test
    void aDestinationAttachesTheAppender() {
        runner.withPropertyValues("surge.logging.logstash.destination=localhost:" + closedPort())
                .run(context -> {
                    assertThat(shipper()).isNotNull();
                    assertThat(shipper().isStarted()).isTrue();
                });
        assertThat(shipper()).as("detached when the context closes").isNull();
    }

    @Test
    void aLogLineIsJsonWithServiceAndMdc() throws Exception {
        try (ServerSocket logstash = new ServerSocket(0)) {
            logstash.setSoTimeout(10_000);
            runner.withPropertyValues("surge.logging.logstash.destination=localhost:" + logstash.getLocalPort())
                    .run(context -> {
                        MDC.put("traceId", "4bf92f3577b34da6a3ce929d0e0e4736");
                        MDC.put("spanId", "00f067aa0ba902b7");
                        MDC.put("requestId", "req-42");
                        try {
                            LOG.info("shipped {}", "line");
                        } finally {
                            MDC.clear();
                        }
                        JsonNode line = JSON.readTree(readLine(logstash));
                        assertThat(line.get("@timestamp").asString()).isNotBlank();
                        assertThat(line.get("level").asString()).isEqualTo("INFO");
                        assertThat(line.get("logger_name").asString()).isEqualTo(LogstashShippingTest.class.getName());
                        assertThat(line.get("message").asString()).isEqualTo("shipped line");
                        assertThat(line.get("service").asString()).isEqualTo("ticket-service");
                        assertThat(line.get("traceId").asString()).isEqualTo("4bf92f3577b34da6a3ce929d0e0e4736");
                        assertThat(line.get("spanId").asString()).isEqualTo("00f067aa0ba902b7");
                        assertThat(line.get("requestId").asString()).isEqualTo("req-42");
                    });
        }
    }

    @Test
    void aDeadLogstashNeverBlocksLogging() {
        runner.withPropertyValues("surge.logging.logstash.destination=localhost:" + closedPort())
                .run(context -> {
                    // 10,000 lines would drown the test output on the console appender; leave only the shipper attached.
                    List<Appender<ILoggingEvent>> others = new ArrayList<>();
                    for (Iterator<Appender<ILoggingEvent>> it = root().iteratorForAppenders(); it.hasNext(); ) {
                        Appender<ILoggingEvent> appender = it.next();
                        if (appender != shipper()) {
                            others.add(appender);
                        }
                    }
                    others.forEach(a -> root().detachAppender(a));
                    try {
                        long start = System.nanoTime();
                        for (int i = 0; i < 10_000; i++) {
                            LOG.info("nobody is listening {}", i);
                        }
                        assertThat(Duration.ofNanos(System.nanoTime() - start)).isLessThan(Duration.ofSeconds(2));
                    } finally {
                        others.forEach(root()::addAppender);
                    }
                });
    }

    @Test
    void logLinesCarryTraceIdEvenWhenNotSampled() throws Exception {
        // A real OpenTelemetry span with the sampler off. Boot puts traceId/spanId into the MDC through a JVM-global OTel
        // context-storage wrapper that cannot be installed per test, so the MDC is filled here from the span exactly as
        // Micrometer Tracing's Slf4JEventListener does on scope attach: the point under test is that an UNSAMPLED span
        // still has real ids and that they reach the shipped line.
        SdkTracerProvider provider = SdkTracerProvider.builder().setSampler(Sampler.alwaysOff()).build();
        try (ServerSocket logstash = new ServerSocket(0)) {
            logstash.setSoTimeout(10_000);
            Tracer tracer = new OtelTracer(
                    OpenTelemetrySdk.builder().setTracerProvider(provider).build().getTracer("test"),
                    new OtelCurrentTraceContext(),
                    event -> {});
            runner.withPropertyValues("surge.logging.logstash.destination=localhost:" + logstash.getLocalPort())
                    .run(context -> {
                        Span span = tracer.nextSpan().name("unsampled").start();
                        try (Tracer.SpanInScope ignored = tracer.withSpan(span)) {
                            assertThat(span.context().sampled()).as("sampling is off").isFalse();
                            MDC.put("traceId", span.context().traceId());
                            MDC.put("spanId", span.context().spanId());
                            LOG.info("inside an unsampled span");
                        } finally {
                            span.end();
                        }
                        JsonNode line = JSON.readTree(readLine(logstash));
                        assertThat(line.get("message").asString()).isEqualTo("inside an unsampled span");
                        assertThat(line.get("traceId").asString()).isEqualTo(span.context().traceId());
                        assertThat(line.get("spanId").asString()).isEqualTo(span.context().spanId());
                    });
        } finally {
            provider.close();
            MDC.clear();
        }
    }

    private static String readLine(ServerSocket logstash) throws IOException {
        try (Socket socket = logstash.accept()) {
            socket.setSoTimeout(10_000);
            BufferedReader in = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.UTF_8));
            return in.readLine();
        }
    }

    /** A port nothing listens on: bound to learn a free number, then released. */
    private static int closedPort() {
        try (ServerSocket socket = new ServerSocket(0)) {
            return socket.getLocalPort();
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }
}
