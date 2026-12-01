package dev.surge.gateway;

import static org.assertj.core.api.Assertions.assertThat;

import dev.surge.gateway.support.GatewayTestBase;
import mockwebserver3.RecordedRequest;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * The kubernetes profile in miniature: Eureka off, the booking route left at its default {@code lb://booking-service},
 * and the instance supplied by Spring Cloud's simple discovery client (what config-repo's application-kubernetes.yml
 * does with the Kubernetes Services' DNS names). Its own application context: the other tests point the route at the
 * stub directly.
 */
class KubernetesDiscoveryRoutingTest extends GatewayTestBase {

    @DynamicPropertySource
    static void simpleDiscovery(DynamicPropertyRegistry registry) {
        registry.add("surge.routes.booking-uri", () -> "lb://booking-service");
        registry.add("spring.cloud.discovery.client.simple.instances.booking-service[0].uri", BOOKING::url);
    }

    @Test
    void aBookingRouteReachesTheInstanceSimpleDiscoveryNames() throws Exception {
        client.post().uri("/api/bookings/holds")
                .header(HttpHeaders.AUTHORIZATION, bearer(userToken("u-k8s")))
                .bodyValue("{}").exchange().expectStatus().isOk();

        RecordedRequest seen = BOOKING.next();
        assertThat(seen).as("booking-service found through simple discovery, no Eureka").isNotNull();
        assertThat(seen.getTarget()).isEqualTo("/api/bookings/holds");
        assertThat(identityFor(seen, "booking-service").subject()).isEqualTo("u-k8s");
    }
}
