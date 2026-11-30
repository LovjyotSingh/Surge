package dev.surge.booking.support;

import io.opentelemetry.context.Context;
import io.opentelemetry.sdk.trace.ReadWriteSpan;
import io.opentelemetry.sdk.trace.ReadableSpan;
import io.opentelemetry.sdk.trace.SpanProcessor;
import io.opentelemetry.sdk.trace.data.SpanData;
import java.time.Duration;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.LinkedBlockingDeque;
import java.util.function.Predicate;
import org.awaitility.Awaitility;

/**
 * The spans booking-service finishes, kept in memory: the shared test context's stand-in for Zipkin. Boot adds every
 * {@link SpanProcessor} bean to the tracer provider, so a span is recorded the moment it ends. It is deliberately not
 * a {@code SpanExporter} bean, which Boot would also feed through its batch processor (every span twice, seconds
 * later). Only the most recent {@value #CAPACITY} spans are kept.
 */
public class RecordedSpans implements SpanProcessor {

    static final int CAPACITY = 10_000;

    private final LinkedBlockingDeque<SpanData> finished = new LinkedBlockingDeque<>(CAPACITY);

    @Override
    public void onStart(Context parentContext, ReadWriteSpan span) {
    }

    @Override
    public boolean isStartRequired() {
        return false;
    }

    @Override
    public void onEnd(ReadableSpan span) {
        SpanData data = span.toSpanData();
        while (!finished.offerLast(data)) {
            finished.pollFirst();
        }
    }

    @Override
    public boolean isEndRequired() {
        return true;
    }

    /** Every span recorded so far, oldest first. */
    public List<SpanData> snapshot() {
        return List.copyOf(finished);
    }

    /** The first finished span that matches, waiting up to five seconds (a span may end just after its response). */
    public SpanData await(String description, Predicate<SpanData> condition) {
        return Awaitility.await(description).atMost(Duration.ofSeconds(5)).pollInterval(Duration.ofMillis(20))
                .until(() -> finished.stream().filter(condition).findFirst(), Optional::isPresent).orElseThrow();
    }
}
