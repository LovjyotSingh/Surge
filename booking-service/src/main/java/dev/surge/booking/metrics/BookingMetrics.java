package dev.surge.booking.metrics;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * The sale's business meters. Every tag value comes from a fixed set (conflict reasons, checkout outcomes): never a
 * user, event, seat, idempotency key or request id.
 *
 * <p>{@code seats_oversold} is a gauge, so it has no {@code _total} suffix. It is refreshed by {@link #refreshOversold}
 * every 30 s and never computed on scrape, so a Prometheus scrape never runs a query against the orders table.
 */
@Component
public class BookingMetrics {

    private static final Logger log = LoggerFactory.getLogger(BookingMetrics.class);
    static final Set<String> CONFLICT_REASONS = Set.of("seat-taken", "hold-exists", "hold-limit", "rate-limited");
    static final Set<String> OUTCOMES = Set.of("confirmed", "conflict", "payment_failed", "error");

    private final MeterRegistry registry;
    private final JdbcTemplate jdbc;
    private final Counter holdsCreated;
    private final Counter ordersConfirmed;
    private final Map<String, Counter> conflicts = new ConcurrentHashMap<>();
    private final Map<String, Timer> checkouts = new ConcurrentHashMap<>();
    private final AtomicLong oversold = new AtomicLong();

    public BookingMetrics(MeterRegistry registry, JdbcTemplate jdbc) {
        this.registry = registry;
        this.jdbc = jdbc;
        this.holdsCreated = Counter.builder("holds_created_total").description("Seat holds created")
                .register(registry);
        this.ordersConfirmed = Counter.builder("orders_confirmed_total").description("Orders confirmed (not replays)")
                .register(registry);
        CONFLICT_REASONS.forEach(this::conflict);
        conflict("other");
        OUTCOMES.forEach(this::checkoutTimer);
        Gauge.builder("seats_oversold", oversold, AtomicLong::get)
                .description("Seats sold more than once: COUNT(*) - COUNT(DISTINCT seat_id) over order_item")
                .register(registry);
    }

    public void holdCreated() {
        holdsCreated.increment();
    }

    /** {@code reason} is a conflict problem slug of the hold path; anything else is counted as {@code other}. */
    public void holdConflict(String reason) {
        conflict(CONFLICT_REASONS.contains(reason) ? reason : "other").increment();
    }

    public void orderConfirmed() {
        ordersConfirmed.increment();
    }

    public Timer.Sample startCheckout() {
        return Timer.start(registry);
    }

    /** {@code outcome} is one of confirmed, conflict, payment_failed, error; anything else is counted as error. */
    public void stopCheckout(Timer.Sample sample, String outcome) {
        sample.stop(checkoutTimer(OUTCOMES.contains(outcome) ? outcome : "error"));
    }

    @Scheduled(fixedDelay = 30_000, initialDelay = 0)
    public void refreshOversold() {
        try {
            Long value = jdbc.queryForObject(
                    "SELECT COUNT(*) - COUNT(DISTINCT seat_id) FROM order_item", Long.class);
            oversold.set(value == null ? 0 : value);
        } catch (RuntimeException e) {
            log.warn("Could not refresh seats_oversold; keeping the last value", e);
        }
    }

    private Counter conflict(String reason) {
        return conflicts.computeIfAbsent(reason, r -> Counter.builder("holds_conflict_total")
                .description("Hold attempts refused, by conflict reason").tag("reason", r).register(registry));
    }

    private Timer checkoutTimer(String outcome) {
        return checkouts.computeIfAbsent(outcome, o -> Timer.builder("checkout_latency")
                .description("Checkout duration by outcome").publishPercentileHistogram(true).tag("outcome", o)
                .register(registry));
    }
}
