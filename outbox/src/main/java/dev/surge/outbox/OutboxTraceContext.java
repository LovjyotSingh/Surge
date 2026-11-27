package dev.surge.outbox;

import io.micrometer.tracing.Span;
import io.micrometer.tracing.Tracer;
import io.micrometer.tracing.propagation.Propagator;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * The only place the outbox touches tracing. {@link #capture()} reads the current span as a W3C traceparent for the
 * writer to store; {@link #open(OutboxMessage)} starts the relay's publish span as a child of the stored one. With no
 * tracer or propagator both are inert, and neither ever throws: tracing must not fail a write or a publish.
 */
public class OutboxTraceContext {

    private static final Logger log = LoggerFactory.getLogger(OutboxTraceContext.class);
    private static final String HEADER = "traceparent";
    private static final Pattern TRACEPARENT = Pattern.compile("00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}");
    private static final Scope NONE = new Scope() {
        @Override
        public void close() { }
    };

    private final Tracer tracer;
    private final Propagator propagator;

    public OutboxTraceContext(Tracer tracer, Propagator propagator) {
        this.tracer = tracer;
        this.propagator = propagator;
    }

    /** The current span as a traceparent, or null when there is none (or tracing is off). */
    public String capture() {
        if (tracer == null || propagator == null) {
            return null;
        }
        try {
            Span span = tracer.currentSpan();
            if (span == null) {
                return null;
            }
            Map<String, String> carrier = new HashMap<>();
            propagator.inject(span.context(), carrier, Map::put);
            String value = carrier.get(HEADER);
            return value != null && TRACEPARENT.matcher(value).matches() ? value : null;
        } catch (RuntimeException e) {
            log.debug("could not capture the trace context for an outbox row", e);
            return null;
        }
    }

    /**
     * Starts a span for publishing the row and makes it current until the returned scope is closed. The parent is the
     * row's stored traceparent; a missing or malformed one starts a new root trace.
     */
    public Scope open(OutboxMessage message) {
        if (tracer == null || propagator == null) {
            return NONE;
        }
        try {
            String traceParent = message.getTraceParent();
            Span.Builder builder;
            if (traceParent != null && TRACEPARENT.matcher(traceParent).matches()) {
                builder = propagator.extract(Map.of(HEADER, traceParent), Map::get);
            } else {
                if (traceParent != null) {
                    log.warn("outbox row id={} has a malformed trace_parent; publishing under a new trace",
                            message.getId());
                }
                builder = tracer.spanBuilder().setNoParent();
            }
            Span span = builder.name("outbox publish").kind(Span.Kind.PRODUCER).start();
            Tracer.SpanInScope inScope = tracer.withSpan(span);
            return new Scope() {
                @Override
                public void error(Throwable error) {
                    try {
                        span.error(error);
                    } catch (RuntimeException e) {
                        log.debug("could not record the publish failure on the span", e);
                    }
                }

                @Override
                public void close() {
                    try {
                        inScope.close();
                    } catch (RuntimeException e) {
                        log.debug("could not close the outbox publish scope", e);
                    } finally {
                        span.end();
                    }
                }
            };
        } catch (RuntimeException e) {
            log.debug("could not start the outbox publish span", e);
            return NONE;
        }
    }

    /** The publish span while it is current. Neither method throws. */
    public interface Scope extends AutoCloseable {
        /** Marks the span as failed; call before close. */
        default void error(Throwable error) { }

        @Override
        void close();
    }
}
