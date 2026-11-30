package dev.surge.common.metrics;

import io.micrometer.core.instrument.Meter;
import io.micrometer.core.instrument.config.MeterFilter;
import io.micrometer.core.instrument.distribution.DistributionStatisticConfig;
import java.time.Duration;

/**
 * Exports bounded SLO buckets for {@code http.server.requests} (Prometheus: {@code http_server_requests_seconds_bucket}),
 * so the dashboards can interpolate a p95 per service. Eight buckets (plus +Inf) per series, never
 * {@code percentiles-histogram} (about 70 buckets per series). Applies only to that timer: other timers keep their own
 * histogram settings. One filter for every service, servlet and reactive (see {@link HttpServerSloAutoConfiguration}).
 */
public class HttpServerSloBuckets implements MeterFilter {

    static final String NAME = "http.server.requests";

    static final double[] SLO_NANOS = {
        Duration.ofMillis(50).toNanos(), Duration.ofMillis(100).toNanos(), Duration.ofMillis(250).toNanos(),
        Duration.ofMillis(500).toNanos(), Duration.ofSeconds(1).toNanos(), Duration.ofSeconds(2).toNanos(),
        Duration.ofSeconds(5).toNanos(), Duration.ofSeconds(10).toNanos()};

    @Override
    public DistributionStatisticConfig configure(Meter.Id id, DistributionStatisticConfig config) {
        if (id.getType() != Meter.Type.TIMER || !NAME.equals(id.getName())) {
            return config;
        }
        return DistributionStatisticConfig.builder().serviceLevelObjectives(SLO_NANOS).build().merge(config);
    }
}
