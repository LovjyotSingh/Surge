package dev.surge.booking.payment;

import dev.surge.common.security.InternalTokenSigner;
import dev.surge.common.security.SurgeEnv;
import io.github.resilience4j.circuitbreaker.CircuitBreaker;
import io.github.resilience4j.retry.Retry;
import org.springframework.web.client.RestClient;

/** Tests outside this package build booking's real HTTP payment client here. */
public final class PaymentClients {

    private PaymentClients() {
    }

    /**
     * The HTTP payment gateway exactly as {@link PaymentClientConfig} builds it (timeouts, {@code svc:booking}
     * signing) from {@code builder}, against {@code baseUrl}. Its own breaker and retry, so the application's
     * {@code payment} breaker is never touched.
     */
    public static HttpPaymentGateway http(RestClient.Builder builder, String baseUrl, InternalTokenSigner signer) {
        return new HttpPaymentGateway(PaymentClientConfig.restClient(builder, baseUrl, signer, SurgeEnv.DEV),
                CircuitBreaker.ofDefaults("payment-test"), Retry.ofDefaults("payment-test"));
    }
}
