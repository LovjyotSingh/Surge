package dev.surge.booking.tracing;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import dev.surge.booking.payment.HttpPaymentGateway;
import dev.surge.booking.payment.PaymentClients;
import dev.surge.booking.payment.PaymentGateway;
import dev.surge.booking.support.Identity;
import dev.surge.booking.support.IntegrationTest;
import dev.surge.booking.support.RecordedSpans;
import dev.surge.booking.support.TestData;
import dev.surge.common.security.InternalTokenSigner;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.tracing.exporter.FinishedSpan;
import io.micrometer.tracing.exporter.SpanExportingPredicate;
import io.micrometer.tracing.otel.bridge.CompositeSpanExporter;
import io.micrometer.tracing.otel.bridge.OtelFinishedSpan;
import io.opentelemetry.api.common.AttributeKey;
import io.opentelemetry.api.trace.SpanKind;
import io.opentelemetry.exporter.zipkin.ZipkinSpanExporter;
import io.opentelemetry.sdk.trace.SdkTracerProvider;
import io.opentelemetry.sdk.trace.data.SpanData;
import io.opentelemetry.sdk.trace.export.BatchSpanProcessor;
import io.opentelemetry.sdk.trace.export.SimpleSpanProcessor;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import mockwebserver3.MockResponse;
import mockwebserver3.MockWebServer;
import mockwebserver3.RecordedRequest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.micrometer.tracing.opentelemetry.autoconfigure.SpanExporters;
import org.springframework.boot.micrometer.tracing.opentelemetry.autoconfigure.SpanProcessors;
import org.springframework.boot.restclient.autoconfigure.RestClientBuilderConfigurer;
import org.springframework.boot.zipkin.autoconfigure.ZipkinConnectionDetails;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.config.ScheduledTask;
import org.springframework.scheduling.config.ScheduledTaskHolder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.web.client.RestClient;

/**
 * booking-service's traces: a checkout's call to payment-service continues the checkout's trace (W3C
 * {@code traceparent}), the request ID is a span tag and never a metric tag, and a Zipkin that is down (this whole
 * context exports to one, {@link IntegrationTest#ZIPKIN_DOWN}) costs requests nothing. Framework plumbing stays out:
 * no Spring Security spans, no trace per scheduled run, and no export of a Redis call with no parent.
 */
@IntegrationTest
class TracingTest {

    /** version-traceId-parentId-flags, lower-case hex (W3C Trace Context). */
    private static final Pattern TRACEPARENT = Pattern.compile("00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})");
    /** Spring Security's span names: "security filterchain before", "secured request", "authorize request"... */
    private static final Pattern SECURITY_SPAN_NAME = Pattern.compile("(?i)(security|secured|authorize|authenticate)\\b");
    private static final String APPROVED ="{\"approved\":true,\"paymentId\":\"pay_trace\",\"declineReason\":null}";

    @Autowired MockMvc mvc;
    @Autowired TestData testData;
    @Autowired JdbcTemplate jdbc;
    /** The type-level spy from @IntegrationTest, delegating to FakePaymentGateway unless a test stubs it. */
    @Autowired PaymentGateway gateway;
    /** Boot's configurer for RestClient builders: the one PaymentClientConfig uses, so observation applies. */
    @Autowired RestClientBuilderConfigurer restClients;
    @Autowired InternalTokenSigner signer;
    @Autowired RecordedSpans spans;
    @Autowired MeterRegistry meters;
    /** What Boot builds the tracer provider from, and what its batch processor exports to. */
    @Autowired SpanProcessors spanProcessors;
    @Autowired SpanExporters spanExporters;
    @Autowired ZipkinConnectionDetails zipkin;
    @Autowired SdkTracerProvider tracerProvider;
    /** The @Scheduled tasks as registered (ScheduledAnnotationBeanPostProcessor). */
    @Autowired ScheduledTaskHolder scheduledTasks;
    /** What Boot hands its span exporter: a span is exported only if every one accepts it. */
    @Autowired ObjectProvider<SpanExportingPredicate> exportingPredicates;

    private MockWebServer payment;

    @BeforeEach
    void reset() {
        testData.resetEvent(1L);
        jdbc.update("DELETE FROM outbox");
        jdbc.update("DELETE FROM payment_in_doubt");
    }

    @AfterEach
    void stopPayment() {
        if (payment != null) {
            payment.close();
        }
    }

    private String hold(String user, int seatId) throws Exception {
        MvcResult r = mvc.perform(post("/api/bookings/holds").with(Identity.user(user))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"eventId\":1,\"seatIds\":[" + seatId + "]}"))
                .andExpect(status().isCreated()).andReturn();
        return JsonPath.read(r.getResponse().getContentAsString(), "$.holdId");
    }

    private ResultActions checkout(String user, String holdId) throws Exception {
        return mvc.perform(post("/api/bookings/orders").with(Identity.user(user))
                .header("Idempotency-Key", "key-" + UUID.randomUUID()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"holdId\":\"" + holdId + "\"}"));
    }

    @Test
    void paymentCallCarriesTheCheckoutTrace() throws Exception {
        payment = new MockWebServer();
        payment.enqueue(new MockResponse.Builder().code(200).addHeader("Content-Type", "application/json")
                .body(APPROVED).build());
        payment.start();
        HttpPaymentGateway http = PaymentClients.http(restClients.configure(RestClient.builder()),
                "http://localhost:" + payment.getPort(), signer);
        doAnswer(call -> http.charge(call.getArgument(0))).when(gateway).charge(any());

        String holdId = hold("u-trace-1", 3);
        checkout("u-trace-1", holdId).andExpect(status().isCreated());

        RecordedRequest charge = payment.takeRequest(5, TimeUnit.SECONDS);
        assertThat(charge).as("the charge reached payment-service").isNotNull();
        assertThat(charge.getHeaders().values("traceparent")).as("traceparent headers").hasSize(1);
        Matcher traceparent = TRACEPARENT.matcher(charge.getHeaders().get("traceparent"));
        assertThat(traceparent.matches()).as("W3C traceparent: " + charge.getHeaders().get("traceparent")).isTrue();
        String traceId = traceparent.group(1);
        String callSpanId = traceparent.group(2);

        SpanData checkoutSpan = spans.await("the checkout's server span",
                s -> s.getKind() == SpanKind.SERVER && s.getTraceId().equals(traceId));
        assertThat(checkoutSpan.getParentSpanContext().isValid()).as("the checkout request started the trace")
                .isFalse();
        assertThat(checkoutSpan.getAttributes().asMap().values()).as("the checkout's span")
                .anySatisfy(value -> assertThat(String.valueOf(value)).contains("/api/bookings/orders"));
        // the charge's parent is a span of that same trace in booking (the HTTP client call)
        SpanData call = spans.await("the payment call's span", s -> s.getSpanId().equals(callSpanId));
        assertThat(call.getTraceId()).isEqualTo(traceId);
        // tracing leaves the internal identity alone
        assertThat(charge.getHeaders().values("X-Surge-Identity")).hasSize(1);
    }

    @Test
    void requestIdIsASpanTagButNeverAMetricTag() throws Exception {
        String requestId = "rid-span-" + UUID.randomUUID();
        mvc.perform(get("/api/bookings/events/1").with(Identity.anonymous()).header("X-Request-Id", requestId))
                .andExpect(status().isOk());

        SpanData server = spans.await("the server span tagged " + requestId, s -> s.getKind() == SpanKind.SERVER
                && requestId.equals(s.getAttributes().get(AttributeKey.stringKey("request.id"))));
        assertThat(server.getParentSpanContext().isValid()).isFalse();
        // as a metric tag it would make one time series per request
        assertThat(meters.find("http.server.requests").timers()).isNotEmpty()
                .allSatisfy(timer -> assertThat(timer.getId().getTag("request.id")).isNull());
    }

    /** A Spring Security observation: its span name, or a {@code spring.security.*} tag. */
    private static boolean isSecuritySpan(SpanData span) {
        return SECURITY_SPAN_NAME.matcher(span.getName()).lookingAt() || span.getAttributes().asMap().keySet().stream()
                .anyMatch(key -> key.getKey().startsWith("spring.security."));
    }

    @Test
    void anAuthenticatedRequestsTraceHasNoSpringSecuritySpans() throws Exception {
        String requestId = "rid-nosec-" + UUID.randomUUID();
        mvc.perform(post("/api/bookings/holds").with(Identity.user("u-trace-3")).header("X-Request-Id", requestId)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"eventId\":1,\"seatIds\":[5]}"))
                .andExpect(status().isCreated());

        // the server span ends last: every span of its request (security filters included) has ended by then
        SpanData server = spans.await("the hold's server span", s -> s.getKind() == SpanKind.SERVER
                && requestId.equals(s.getAttributes().get(AttributeKey.stringKey("request.id"))));
        List<SpanData> trace = spans.snapshot().stream().filter(s -> s.getTraceId().equals(server.getTraceId()))
                .toList();
        assertThat(trace).as("the hold's spans").isNotEmpty().noneMatch(TracingTest::isSecuritySpan);
        // the hold's Redis calls are children of the request, and still exported
        assertThat(trace).filteredOn(TracingTest::isRedis).as("the hold's Redis spans").isNotEmpty()
                .allMatch(s -> s.getParentSpanContext().isValid()).allMatch(this::exported);
    }

    private static boolean isRedis(SpanData span) {
        return "redis".equals(span.getAttributes().get(AttributeKey.stringKey("db.system")));
    }

    /** What Boot's exporter does with the span: every SpanExportingPredicate bean must accept it. */
    private boolean exported(SpanData span) {
        FinishedSpan finished = OtelFinishedSpan.fromOtel(span);
        return exportingPredicates.orderedStream().allMatch(p -> p.isExportable(finished));
    }

    @Test
    void aScheduledRunStartsNoTraceAndItsRedisCallsAreNotExported() {
        // the real scheduled task: the runnable the scheduler calls, its observation included, run on this thread
        Runnable sweep = scheduledTasks.getScheduledTasks().stream().map(ScheduledTask::getTask)
                .filter(task -> task.toString().endsWith("HoldExpirySweeper.scheduledSweep")).findFirst()
                .orElseThrow().getRunnable();
        Set<String> before = spans.snapshot().stream().map(SpanData::getSpanId).collect(Collectors.toSet());

        sweep.run();

        SpanData redis = spans.await("the sweep's Redis call", s -> !before.contains(s.getSpanId()) && isRedis(s)
                && s.getName().startsWith("zrange"));
        assertThat(redis.getParentSpanContext().isValid()).as("the sweep's Redis call has no parent span").isFalse();
        assertThat(exported(redis)).as("a Redis call with no parent is exported").isFalse();
        // the run's own span would have ended on this thread, before run() returned
        assertThat(spans.snapshot()).filteredOn(s -> !before.contains(s.getSpanId())).as("spans of the run")
                .noneMatch(s -> s.getName().startsWith("task ")
                        || s.getAttributes().get(AttributeKey.stringKey("code.function")) != null);
    }

    @Test
    void requestsSucceedWhenZipkinIsDown() throws Exception {
        // the export is really on in this context, aimed at a port nothing listens on
        assertThat(spanExporters.list()).hasAtLeastOneElementOfType(ZipkinSpanExporter.class);
        assertThat(zipkin.getSpanEndpoint()).isEqualTo(IntegrationTest.ZIPKIN_DOWN);
        // ...and a request never waits for it: the exporters are reached only through Boot's BatchSpanProcessor (its
        // own thread, a bounded queue that drops when full). No SimpleSpanProcessor, or any other processor that
        // exports while the span ends, i.e. on the request's thread: only the test's in-memory RecordedSpans.
        assertThat(spanProcessors.list()).as("the tracer provider's span processors")
                .noneMatch(SimpleSpanProcessor.class::isInstance)
                .allMatch(p -> p instanceof BatchSpanProcessor || p instanceof RecordedSpans)
                .filteredOn(BatchSpanProcessor.class::isInstance).singleElement()
                .satisfies(batch -> assertThat(((BatchSpanProcessor) batch).getSpanExporter())
                        .as("the batch processor feeds Boot's composite of the exporters")
                        .isInstanceOf(CompositeSpanExporter.class));

        String holdId = hold("u-trace-2", 4);
        checkout("u-trace-2", holdId).andExpect(status().isCreated());

        // send everything queued to the dead Zipkin now: it fails on the exporter's thread, and nothing else notices
        assertThat(tracerProvider.forceFlush().join(15, TimeUnit.SECONDS).isDone()).isTrue();
        mvc.perform(get("/api/bookings/events/1").with(Identity.anonymous())).andExpect(status().isOk());
    }
}
