package dev.surge.outbox;

/**
 * Saves an outbox row inside the caller's transaction, stamping it with the W3C traceparent of the current span so
 * the relay can continue that trace when it publishes later.
 */
public class OutboxWriter {

    private final OutboxRepository repository;
    private final OutboxTraceContext traceContext;

    public OutboxWriter(OutboxRepository repository, OutboxTraceContext traceContext) {
        this.repository = repository;
        this.traceContext = traceContext;
    }

    public OutboxMessage save(OutboxMessage message) {
        message.setTraceParent(traceContext.capture());
        return repository.save(message);
    }
}
