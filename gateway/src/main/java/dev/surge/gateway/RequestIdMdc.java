package dev.surge.gateway;

import io.micrometer.context.ThreadLocalAccessor;
import org.slf4j.MDC;

/**
 * The MDC's {@code requestId} as a context-propagation thread local: with {@code spring.reactor.context-propagation:
 * auto}, Reactor sets it from the Reactor context entry {@link RequestIdFilter} writes ({@link RequestIdFilter#ATTRIBUTE})
 * on whatever thread a request continues on, and removes it afterwards. Registered through
 * {@code META-INF/services/io.micrometer.context.ThreadLocalAccessor}. {@code traceId} and {@code spanId} need nothing
 * of this kind: the tracer puts them in the MDC whenever the request's span is current.
 */
public class RequestIdMdc implements ThreadLocalAccessor<String> {

    @Override
    public Object key() {
        return RequestIdFilter.ATTRIBUTE;
    }

    @Override
    public String getValue() {
        return MDC.get(RequestIdFilter.MDC_KEY);
    }

    @Override
    public void setValue(String value) {
        MDC.put(RequestIdFilter.MDC_KEY, value);
    }

    @Override
    public void setValue() {
        MDC.remove(RequestIdFilter.MDC_KEY);
    }
}
