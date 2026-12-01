package dev.surge.booking.payment;

import static org.assertj.core.api.Assertions.assertThat;

import dev.surge.common.security.IdentityTokens;
import dev.surge.common.security.InternalTokenSigner;
import io.github.resilience4j.circuitbreaker.CircuitBreakerRegistry;
import io.github.resilience4j.retry.RetryRegistry;
import java.math.BigDecimal;
import mockwebserver3.MockResponse;
import mockwebserver3.MockWebServer;
import mockwebserver3.RecordedRequest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.autoconfigure.AutoConfigurations;
import org.springframework.boot.restclient.autoconfigure.RestClientAutoConfiguration;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.cloud.client.CommonsClientAutoConfiguration;
import org.springframework.cloud.client.discovery.composite.CompositeDiscoveryClientAutoConfiguration;
import org.springframework.cloud.client.discovery.simple.SimpleDiscoveryClientAutoConfiguration;
import org.springframework.cloud.loadbalancer.config.BlockingLoadBalancerClientAutoConfiguration;
import org.springframework.cloud.commons.util.UtilAutoConfiguration;

/**
 * Kubernetes: with Eureka off, booking's real payment client ({@code http://payment-service}, load balanced) is
 * answered by the instance Spring Cloud's simple discovery client lists for {@code payment-service}.
 */
class PaymentSimpleDiscoveryTest {

    private MockWebServer payment;

    @BeforeEach
    void start() throws Exception {
        payment = new MockWebServer();
        payment.enqueue(new MockResponse.Builder().code(200).addHeader("Content-Type", "application/json")
                .body("{\"approved\":true,\"paymentId\":\"pay_k8s\",\"declineReason\":null}").build());
        payment.start();
    }

    @AfterEach
    void stop() {
        payment.close();
    }

    @Test
    void aPaymentCallReachesTheInstanceSimpleDiscoveryNames() throws Exception {
        new ApplicationContextRunner()
                .withBean(CircuitBreakerRegistry.class, CircuitBreakerRegistry::ofDefaults)
                .withBean(RetryRegistry.class, RetryRegistry::ofDefaults)
                .withBean(InternalTokenSigner.class, () -> IdentityTokens.signer("svc:booking"))
                .withConfiguration(AutoConfigurations.of(RestClientAutoConfiguration.class,
                        UtilAutoConfiguration.class, CommonsClientAutoConfiguration.class,
                        SimpleDiscoveryClientAutoConfiguration.class,
                        CompositeDiscoveryClientAutoConfiguration.class,
                        org.springframework.cloud.client.loadbalancer.LoadBalancerAutoConfiguration.class,
                        org.springframework.cloud.loadbalancer.config.LoadBalancerAutoConfiguration.class,
                        BlockingLoadBalancerClientAutoConfiguration.class))
                .withUserConfiguration(PaymentClientConfig.class)
                .withPropertyValues("surge.payment.mode=http", "eureka.client.enabled=false",
                        "spring.cloud.discovery.client.simple.instances.payment-service[0].uri=http://localhost:"
                                + payment.getPort())
                .run(ctx -> {
                    assertThat(ctx).hasNotFailed();
                    PaymentResult result = ctx.getBean(PaymentGateway.class)
                            .charge(new PaymentRequest("u1:k1", "u1", new BigDecimal("4999.00")));

                    assertThat(result.approved()).isTrue();
                    assertThat(result.paymentId()).isEqualTo("pay_k8s");
                    RecordedRequest seen = payment.takeRequest();
                    assertThat(seen.getTarget()).isEqualTo("/api/payments");
                });
    }
}
