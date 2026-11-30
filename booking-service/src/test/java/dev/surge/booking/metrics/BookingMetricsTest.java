package dev.surge.booking.metrics;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import dev.surge.booking.support.Identity;
import dev.surge.booking.support.IntegrationTest;
import dev.surge.booking.support.TestData;
import io.micrometer.core.instrument.Meter;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Tag;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.ResultActions;

/** The sale's business meters, read from the shared context's registry as before/after deltas. */
@IntegrationTest
class BookingMetricsTest {

    private static final Set<String> OWN = Set.of("holds_placed_total", "holds_conflict_total",
            "orders_confirmed_total", "checkout_latency", "seats_oversold");

    @Autowired MockMvc mvc;
    @Autowired MeterRegistry meters;
    @Autowired TestData testData;
    @Autowired JdbcTemplate jdbc;
    @Autowired BookingMetrics metrics;

    @BeforeEach
    void reset() {
        testData.resetEvent(1L);
        jdbc.update("DELETE FROM outbox");
    }

    private ResultActions hold(String user, String seatIdsJson) throws Exception {
        return mvc.perform(post("/api/bookings/holds").with(Identity.user(user)).contentType(MediaType.APPLICATION_JSON)
                .content("{\"eventId\":1,\"seatIds\":" + seatIdsJson + "}"));
    }

    private double count(String name, String... tags) {
        var c = meters.find(name).tags(tags).counter();
        return c == null ? 0 : c.count();
    }

    private long latencyCount(String outcome) {
        var t = meters.find("checkout_latency").tag("outcome", outcome).timer();
        return t == null ? 0 : t.count();
    }

    @Test
    void aSuccessfulHoldCountsOnePlaced() throws Exception {
        double before = count("holds_placed_total");
        hold("u1", "[1]").andExpect(status().isCreated());
        assertThat(count("holds_placed_total") - before).isEqualTo(1);
    }

    @Test
    void aTakenSeatCountsOneConflictWithReasonSeatTaken() throws Exception {
        hold("u1", "[1,2]").andExpect(status().isCreated());
        double before = count("holds_conflict_total", "reason", "seat-taken");
        double placed = count("holds_placed_total");
        hold("u2", "[2,3]").andExpect(status().isConflict());
        assertThat(count("holds_conflict_total", "reason", "seat-taken") - before).isEqualTo(1);
        assertThat(count("holds_placed_total")).isEqualTo(placed);
    }

    @Test
    void anUnknownConflictReasonIsOther() {
        double before = count("holds_conflict_total", "reason", "other");
        metrics.holdConflict("u-12345-not-a-slug");
        assertThat(count("holds_conflict_total", "reason", "other") - before).isEqualTo(1);
        assertThat(meters.find("holds_conflict_total").meters()).allSatisfy(m -> assertThat(
                m.getId().getTag("reason")).isIn("seat-taken", "hold-exists", "hold-limit", "rate-limited", "other"));
    }

    @Test
    void aConfirmedCheckoutCountsOneOrderAndRecordsLatency() throws Exception {
        MvcResult h = hold("u1", "[1,2]").andExpect(status().isCreated()).andReturn();
        String holdId = JsonPath.read(h.getResponse().getContentAsString(), "$.holdId");
        double orders = count("orders_confirmed_total");
        long latency = latencyCount("confirmed");

        mvc.perform(post("/api/bookings/orders").with(Identity.user("u1")).header("Idempotency-Key", "metrics-key-1")
                .contentType(MediaType.APPLICATION_JSON).content("{\"holdId\":\"" + holdId + "\"}"))
                .andExpect(status().isCreated());

        assertThat(count("orders_confirmed_total") - orders).isEqualTo(1);
        assertThat(latencyCount("confirmed") - latency).isEqualTo(1);
        assertThat(meters.find("checkout_latency").tag("outcome", "confirmed").timer().takeSnapshot()
                .histogramCounts()).isNotEmpty();
    }

    @Test
    void aCheckoutOfAnExpiredHoldIsAConflictNotAnError() throws Exception {
        // an expired hold is gone from Redis, exactly like one that never existed: routine during a sale
        long conflict = latencyCount("conflict");
        long error = latencyCount("error");

        mvc.perform(post("/api/bookings/orders").with(Identity.user("u1")).header("Idempotency-Key", "metrics-key-3")
                .contentType(MediaType.APPLICATION_JSON).content("{\"holdId\":\"" + UUID.randomUUID() + "\"}"))
                .andExpect(status().isNotFound());

        assertThat(latencyCount("conflict") - conflict).isEqualTo(1);
        assertThat(latencyCount("error") - error).isZero();
    }

    @Test
    void oversoldGaugeIsZeroAfterSales() throws Exception {
        MvcResult h = hold("u1", "[1,2]").andExpect(status().isCreated()).andReturn();
        String holdId = JsonPath.read(h.getResponse().getContentAsString(), "$.holdId");
        mvc.perform(post("/api/bookings/orders").with(Identity.user("u1")).header("Idempotency-Key", "metrics-key-2")
                .contentType(MediaType.APPLICATION_JSON).content("{\"holdId\":\"" + holdId + "\"}"))
                .andExpect(status().isCreated());

        metrics.refreshOversold();

        assertThat(meters.get("seats_oversold").gauge().value()).isZero();
    }

    @Test
    void customMetersHaveBoundedTags() throws Exception {
        for (int i = 1; i <= 3; i++) {
            MvcResult h = hold("bounded-user-" + i, "[" + i + "]").andExpect(status().isCreated()).andReturn();
            String holdId = JsonPath.read(h.getResponse().getContentAsString(), "$.holdId");
            mvc.perform(post("/api/bookings/orders").with(Identity.user("bounded-user-" + i))
                    .header("Idempotency-Key", "bounded-key-" + i).contentType(MediaType.APPLICATION_JSON)
                    .content("{\"holdId\":\"" + holdId + "\"}")).andExpect(status().isCreated());
        }
        hold("bounded-user-9", "[1]").andExpect(status().isConflict());
        metrics.refreshOversold();

        List<Meter> own = meters.getMeters().stream().filter(m -> OWN.contains(m.getId().getName())).toList();
        assertThat(own.stream().map(m -> m.getId().getName()).distinct()).containsExactlyInAnyOrderElementsOf(OWN);
        for (Meter m : own) {
            for (Tag t : m.getId().getTags()) {
                assertThat(t.getKey()).as(m.getId().getName()).isIn("reason", "outcome", "application");
                assertThat(t.getValue()).as(m.getId().getName() + "." + t.getKey())
                        .doesNotContainPattern("(?i)bounded|user|[0-9]{2,}|[0-9a-f]{8}-[0-9a-f]{4}-");
            }
        }
    }

    @Test
    void virtualThreadAndBreakerMetricsAreExported() throws Exception {
        String auth = "Basic " + Base64.getEncoder().encodeToString(
                ("prometheus:" + IntegrationTest.METRICS_PASSWORD).getBytes(StandardCharsets.UTF_8));
        String body = mvc.perform(get("/actuator/prometheus").header(HttpHeaders.AUTHORIZATION, auth))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertThat(body).contains("jvm_threads_virtual");
        assertThat(body).contains("resilience4j_circuitbreaker_state");
    }

    /**
     * The names the dashboards and alerts query, read from the real scrape. The Prometheus client rewrites some
     * suffixes on export (a counter registered as {@code holds_created_total} came out as {@code holds_total}), so a
     * registry name alone proves nothing about what Prometheus stores.
     */
    @Test
    void ownMetersAreExportedUnderTheNamesTheDashboardsQuery() throws Exception {
        hold("u1", "[1]").andExpect(status().isCreated());
        String auth = "Basic " + Base64.getEncoder().encodeToString(
                ("prometheus:" + IntegrationTest.METRICS_PASSWORD).getBytes(StandardCharsets.UTF_8));
        String body = mvc.perform(get("/actuator/prometheus").header(HttpHeaders.AUTHORIZATION, auth))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        List<String> exported = body.lines().filter(l -> !l.isBlank() && !l.startsWith("#"))
                .map(l -> l.split("[{ ]", 2)[0]).distinct().toList();
        assertThat(exported).contains("holds_placed_total", "holds_conflict_total", "orders_confirmed_total",
                "checkout_latency_seconds_bucket", "seats_oversold", "outbox_backlog");
    }
}
