-- W3C traceparent of the span that wrote the row, so the relay continues that trace. Null for older rows.
ALTER TABLE outbox ADD COLUMN trace_parent VARCHAR(55) NULL;
