package dev.surge.common.metrics;

import static org.assertj.core.api.Assertions.assertThat;

import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.time.Duration;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.boot.autoconfigure.AutoConfigurations;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

/** http.server.requests gets the bounded SLO buckets, nothing else changes. */
class HttpServerSloBucketsTest {

    private static final List<Duration> BUCKETS = List.of(Duration.ofMillis(50), Duration.ofMillis(100),
            Duration.ofMillis(250), Duration.ofMillis(500), Duration.ofSeconds(1), Duration.ofSeconds(2),
            Duration.ofSeconds(5), Duration.ofSeconds(10));

    private static List<Duration> bucketsOf(Timer timer) {
        return Arrays.stream(timer.takeSnapshot().histogramCounts()).map(c -> c.bucket(TimeUnit.MILLISECONDS))
                .map(ms -> Duration.ofMillis(Math.round(ms))).toList();
    }

    @Test
    void httpServerRequestsGetsExactlyTheSloBuckets() {
        MeterRegistry registry = new SimpleMeterRegistry();
        registry.config().meterFilter(new HttpServerSloBuckets());
        Timer timer = Timer.builder("http.server.requests").tag("uri", "/x").register(registry);
        timer.record(Duration.ofMillis(120));
        assertThat(bucketsOf(timer)).containsExactlyElementsOf(BUCKETS);
        assertThat(timer.takeSnapshot().histogramCounts()[2].count()).isEqualTo(1); // 250 ms: the 120 ms call
    }

    @Test
    void anUnrelatedTimerIsNotChanged() {
        MeterRegistry registry = new SimpleMeterRegistry();
        registry.config().meterFilter(new HttpServerSloBuckets());
        Timer other = Timer.builder("checkout.latency").serviceLevelObjectives(Duration.ofMillis(5), Duration.ofMillis(7)).register(registry);
        Timer plain = Timer.builder("something.else").register(registry);
        other.record(Duration.ofMillis(120));
        assertThat(plain.takeSnapshot().histogramCounts()).isEmpty();
        // a timer with its own histogram keeps exactly it
        assertThat(bucketsOf(other)).containsExactly(Duration.ofMillis(5), Duration.ofMillis(7));
    }

    @Test
    void theAutoConfigurationRegistersTheFilterInAnyApplicationType() {
        new ApplicationContextRunner().withConfiguration(AutoConfigurations.of(HttpServerSloAutoConfiguration.class))
                .run(context -> assertThat(context).hasSingleBean(HttpServerSloBuckets.class));
    }
}
