package dev.surge.common.web;

import io.micrometer.common.KeyValue;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.UUID;
import java.util.regex.Pattern;
import org.slf4j.MDC;
import org.springframework.core.Ordered;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.filter.ServerHttpObservationFilter;

/**
 * Propagates or generates a request ID, exposing it via MDC and the response header. An incoming id is kept only when
 * it matches {@link #SAFE_ID} (the gateway's rule); anything else, such as {@code a b<script>} or a line break, is
 * replaced by a fresh UUID, so a caller that reaches a service directly cannot forge log lines (SEC-26).
 *
 * <p>The id is also the tag {@value #SPAN_TAG} on the request's span: a high-cardinality key value of the request's
 * observation (Boot's {@link ServerHttpObservationFilter}, which runs just before this filter, see {@link #ORDER}).
 * Never a low-cardinality one: those become metric tags, and one time series per request would sink Prometheus.
 */
public class RequestIdFilter extends OncePerRequestFilter {

    public static final String HEADER = "X-Request-Id";
    public static final String MDC_KEY = "requestId";
    /** The request's span carries the id under this tag (Zipkin: {@code request.id}). */
    public static final String SPAN_TAG = "request.id";
    /**
     * Right after Boot's {@code ServerHttpObservationFilter} ({@code HIGHEST_PRECEDENCE + 1}), so the request's
     * observation already exists, and still before every other filter (Spring Security's chain is at -100).
     */
    public static final int ORDER = Ordered.HIGHEST_PRECEDENCE + 2;
    static final int MAX_LENGTH = 64;
    /** The same pattern the gateway applies at the edge. */
    public static final Pattern SAFE_ID = Pattern.compile("^[A-Za-z0-9._-]{1," + MAX_LENGTH + "}$");

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String incoming = request.getHeader(HEADER);
        String id = incoming != null && SAFE_ID.matcher(incoming).matches() ? incoming : UUID.randomUUID().toString();
        ServerHttpObservationFilter.findObservationContext(request)
                .ifPresent(context -> context.addHighCardinalityKeyValue(KeyValue.of(SPAN_TAG, id)));
        MDC.put(MDC_KEY, id);
        response.setHeader(HEADER, id);
        try {
            chain.doFilter(request, response);
        } finally {
            MDC.remove(MDC_KEY);
        }
    }
}
