package dev.surge.booking.support;

import dev.surge.outbox.OutboxPublisher;
import dev.surge.booking.order.OrderReader;
import dev.surge.booking.order.OrderWriter;
import dev.surge.booking.payment.PaymentGateway;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

/**
 * One shared Spring context for every integration test (never add field-level mocks or test properties: each
 * variation would start a second context with new containers).
 *
 * <p>PaymentGateway is wrapped in a Mockito spy (delegating to the real FakePaymentGateway), as are OutboxPublisher
 * (the real RoutingOutboxPublisher) and KafkaTemplate; tests can stub declines or publish failures and verify refunds, and Mockito
 * resets the spies after each test. The outbox poll, hold sweep and payment reconcile intervals are pushed to PT1H so the schedulers
 * never race tests; tests drive them explicitly through {@code OutboxRelay.relayBatch()},
 * {@code OutboxPoller.poll()} and {@code HoldExpirySweeper.sweep()}.
 *
 * <p>Tracing: every request is traced (sampling 1.0) and its spans are kept in memory by {@link RecordedSpans}. The
 * Zipkin export is ON and points at {@link #ZIPKIN_DOWN}, a port nothing listens on, so every test runs against a
 * Zipkin that is down ({@code TracingTest.requestsSucceedWhenZipkinIsDown}); the exporter's (throttled) warnings
 * about it are switched off here only, since they are the expected outcome.
 */
@Target(ElementType.TYPE)
@Retention(RetentionPolicy.RUNTIME)
@SpringBootTest(properties = {"surge.outbox.poll-interval=PT1H", "surge.hold.sweep-interval=PT1H",
        "surge.payment.reconcile-interval=PT1H", "eureka.client.enabled=false", "spring.cloud.config.enabled=false",
        "surge.metrics.password=" + IntegrationTest.METRICS_PASSWORD,
        "management.tracing.sampling.probability=1.0",
        "management.tracing.export.zipkin.endpoint=" + IntegrationTest.ZIPKIN_DOWN,
        "logging.level.io.opentelemetry.exporter.zipkin=OFF"})
@AutoConfigureMockMvc
@MockitoSpyBean(types = {PaymentGateway.class, OutboxPublisher.class, KafkaTemplate.class, OrderWriter.class,
        OrderReader.class})
@Import({TestcontainersConfig.class, TestData.class, RecordedSpans.class})
public @interface IntegrationTest {

    /** The scrape user's password for every test ({@code surge.metrics.password}); the user is the default. */
    String METRICS_PASSWORD = "test-scrape-password-0123456789";

    /** Zipkin's span API on port 9 (discard), where nothing listens on a developer machine or a CI runner. */
    String ZIPKIN_DOWN = "http://127.0.0.1:9/api/v2/spans";
}
