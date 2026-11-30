package dev.surge.common.logging;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.LoggerContext;
import ch.qos.logback.core.util.Duration;
import java.util.List;
import net.logstash.logback.appender.LogstashTcpSocketAppender;
import net.logstash.logback.encoder.LogstashEncoder;
import org.slf4j.ILoggerFactory;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.DisposableBean;
import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.core.env.Environment;

/**
 * Ships every log event to Logstash as one JSON line, in addition to the console (which is left exactly as it is).
 * Active only when {@code surge.logging.logstash.destination} (env {@code SURGE_LOGSTASH_DESTINATION}, for example
 * {@code logstash:5000}) is set and not blank; without it nothing is attached and nothing changes.
 *
 * <p>Each line carries the encoder's standard fields ({@code @timestamp}, {@code level}, {@code logger_name},
 * {@code thread_name}, {@code message}, {@code stack_trace} for an exception ...), {@code service} =
 * {@code spring.application.name}, and of the MDC only {@code traceId}, {@code spanId} and {@code requestId}
 * ({@link #SHIPPED_MDC_KEYS}). Nothing else: no other MDC key a library may set, and none of the Logback context
 * properties ({@code PID}, {@code CONSOLE_LOG_PATTERN} ...).
 *
 * <p>Logging must never wait for Logstash. {@link LogstashTcpSocketAppender} hands events to a ring buffer (8192) that
 * a background thread drains into the socket, and an event arriving at a full buffer is dropped instead of blocking the
 * caller. A Logstash that is down costs reconnect attempts (one per second) on that background thread and nothing else.
 * The appender is detached and stopped when the context closes, so restarts and tests leak neither it nor its threads.
 */
@AutoConfiguration
public class LogstashShipping implements DisposableBean {

    static final String APPENDER_NAME = "SURGE_LOGSTASH";
    static final String DESTINATION = "surge.logging.logstash.destination";
    /** The same setting as the plain environment variable, so no service has to map it into its own config. */
    static final String DESTINATION_ENV = "SURGE_LOGSTASH_DESTINATION";

    private static final int RING_BUFFER_SIZE = 8192;
    /** The only MDC keys a line carries: any other key a library puts in the MDC stays out of the logs. */
    static final List<String> SHIPPED_MDC_KEYS = List.of("traceId", "spanId", "requestId");

    private LogstashTcpSocketAppender appender;

    LogstashShipping(Environment environment) {
        String destination = environment.getProperty(DESTINATION, environment.getProperty(DESTINATION_ENV, ""));
        if (destination.isBlank() || !(LoggerFactory.getILoggerFactory() instanceof LoggerContext context)) {
            return;
        }
        String service = environment.getProperty("spring.application.name", "unknown");
        try {
            appender = appender(context, destination.strip(), service);
            context.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME).addAppender(appender);
        } catch (RuntimeException e) {
            // Observability must never stop the service: a malformed destination (logstash:abc, logstash:) just means no
            // shipping. Neither the value nor the exception text is logged, so nothing but the property name leaks.
            LoggerFactory.getLogger(LogstashShipping.class).warn(
                    "{} is not a valid host:port ({}); logs are not shipped to Logstash", DESTINATION, e.getClass().getSimpleName());
            if (appender != null) {
                appender.stop();
                appender = null;
            }
        }
    }

    private static LogstashTcpSocketAppender appender(LoggerContext context, String destination, String service) {
        LogstashEncoder encoder = new LogstashEncoder();
        encoder.setContext(context);
        encoder.setCustomFields("{\"service\":" + quote(service) + "}");
        // No Logback context properties (Boot puts PID, CONSOLE_LOG_PATTERN, LOG_FILE ... there) and only the listed MDC keys.
        encoder.setIncludeContext(false);
        SHIPPED_MDC_KEYS.forEach(encoder::addIncludeMdcKeyName);
        encoder.start();

        LogstashTcpSocketAppender appender = new LogstashTcpSocketAppender();
        try {
            appender.setContext(context);
            appender.setName(APPENDER_NAME);
            appender.addDestination(destination);
            appender.setRingBufferSize(RING_BUFFER_SIZE);
            // Drop-on-full made explicit: a full ring buffer drops the event at once instead of waiting for room.
            appender.setAppendTimeout(Duration.buildByMilliseconds(0));
            appender.setKeepAliveDuration(Duration.buildByMinutes(5));
            appender.setReconnectionDelay(Duration.buildByMilliseconds(1000));
            // Closing the context must not wait out the default minute for a Logstash that is not there.
            appender.setShutdownGracePeriod(Duration.buildBySeconds(2));
            appender.setEncoder(encoder);
            appender.start();
        } catch (RuntimeException e) {
            appender.stop();
            encoder.stop();
            throw e;
        }
        return appender;
    }

    @Override
    public void destroy() {
        if (appender == null) {
            return;
        }
        ILoggerFactory factory = LoggerFactory.getILoggerFactory();
        if (factory instanceof LoggerContext context) {
            Logger root = context.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME);
            root.detachAppender(appender);
        }
        ((LogstashEncoder) appender.getEncoder()).stop();
        appender.stop();
        appender = null;
    }

    private static String quote(String value) {
        return "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\"";
    }
}
