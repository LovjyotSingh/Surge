#!/bin/bash
# One-shot setup run by the es-obs-init container (compose.observability.yaml only) on every `compose up`, idempotent:
# the logs-surge-YYYY.MM.dd indices and the users that write and read them, in the Elasticsearch catalog uses.
# compose.yaml's es-init (docker/elasticsearch/init.sh) is not involved, so a failure here stops only the observability
# containers that wait for this one (logstash, kibana, kibana-init, grafana), never catalog-service.
#
#   - ILM policy and index template logs-surge: plain daily indices (one shard, no replica: a single node) with
#     keyword trace/request/service fields, deleted after 7 days, so logs cannot fill the disk catalog's index is on.
#     The template outranks Elasticsearch's built-in logs-*-* data-stream template.
#   - role logs_writer: create_doc and create_index on logs-surge-* only (append only: it can add a log line and
#     create the day's index, never overwrite, update or delete); user logstash_writer (Logstash, action "create").
#   - role logs_reader: read and view_index_metadata on logs-surge-* only; users kibana_reader (with the built-in
#     kibana_admin: the person signing in to Kibana) and grafana_reader (Grafana's log data source).
#     Both roles also have cluster "monitor" (read-only): Logstash and Grafana read the cluster's version and license.
#   - the built-in kibana_system user's password (Kibana's own connection).
# The "elastic" superuser password (ELASTIC_PASSWORD) is used only here and in es-init.
set -euo pipefail

# S10: each password comes from its compose secret file, /run/secrets/env/<NAME> (a variable of the same name, if set,
# wins), into a shell variable that is never exported.
for name in ELASTIC_PASSWORD LOGSTASH_WRITER_PASSWORD KIBANA_SYSTEM_PASSWORD KIBANA_READER_PASSWORD \
    GRAFANA_READER_PASSWORD; do
    secret_file=/run/secrets/env/$name
    if [[ -z ${!name:-} && -r $secret_file ]]; then
        value=$(< "$secret_file")
        printf -v "$name" '%s' "${value%$'\r'}"
    fi
    if [[ ! ${!name:-} =~ ^[A-Za-z0-9._~-]{16,}$ ]]; then
        echo "$name must be at least 16 URL-safe characters (run docker/gen-secrets.sh)" >&2
        exit 1
    fi
done

umask 077
es=http://elasticsearch:9200
# curl reads the credentials from a config file, so they are never on a command line.
printf 'user = "elastic:%s"\n' "$ELASTIC_PASSWORD" > /tmp/curl-elastic.cfg

echo "es-obs-init: waiting for Elasticsearch"
for attempt in $(seq 1 90); do
    status=$(curl -s -K /tmp/curl-elastic.cfg -o /dev/null -w '%{http_code}' \
        "$es/_cluster/health?wait_for_status=yellow&timeout=5s" || true)
    if [ "$status" = 200 ]; then
        break
    fi
    if [ "$attempt" -eq 90 ]; then
        echo "es-obs-init: Elasticsearch did not become ready (last HTTP status: $status)" >&2
        exit 1
    fi
    sleep 2
done

# <method> <path>: sends the JSON body on stdin as elastic (create or replace: each call is idempotent).
es_call() {
    curl -fsS -K /tmp/curl-elastic.cfg -X "$1" "$es/$2" -H 'Content-Type: application/json' --data-binary @- \
        > /dev/null
}

printf '%s' '{"policy":{"phases":{"hot":{"actions":{}},"delete":{"min_age":"7d","actions":{"delete":{}}}}}}' \
    | es_call PUT _ilm/policy/logs-surge
printf '%s' '{
  "index_patterns": ["logs-surge-*"],
  "priority": 200,
  "template": {
    "settings": {"number_of_shards": 1, "number_of_replicas": 0, "index.lifecycle.name": "logs-surge"},
    "mappings": {
      "dynamic_templates": [
        {"strings": {"match_mapping_type": "string", "mapping": {"type": "keyword", "ignore_above": 1024}}}
      ],
      "properties": {
        "@timestamp": {"type": "date"},
        "message": {"type": "text"},
        "stack_trace": {"type": "text"},
        "service": {"type": "keyword"},
        "level": {"type": "keyword"},
        "level_value": {"type": "integer"},
        "traceId": {"type": "keyword"},
        "spanId": {"type": "keyword"},
        "requestId": {"type": "keyword"},
        "logger_name": {"type": "keyword"},
        "thread_name": {"type": "keyword"}
      }
    }
  },
  "_meta": {"description": "Surge service logs from Logstash (docker/observability/elasticsearch/init.sh)"}
}' | es_call PUT _index_template/logs-surge
echo "es-obs-init: ILM policy and index template logs-surge in place"

printf '%s' '{"cluster":["monitor"],"indices":[{"names":["logs-surge-*"],"privileges":["create_doc","create_index"]}]}' \
    | es_call PUT _security/role/logs_writer
printf '%s' '{"cluster":["monitor"],"indices":[{"names":["logs-surge-*"],"privileges":["read","view_index_metadata"]}]}' \
    | es_call PUT _security/role/logs_reader
echo "es-obs-init: roles logs_writer and logs_reader in place"

printf '{"password":"%s","roles":["logs_writer"],"full_name":"Logstash"}' "$LOGSTASH_WRITER_PASSWORD" \
    | es_call PUT _security/user/logstash_writer
printf '{"password":"%s","roles":["kibana_admin","logs_reader"],"full_name":"Kibana sign-in"}' \
    "$KIBANA_READER_PASSWORD" | es_call PUT _security/user/kibana_reader
printf '{"password":"%s","roles":["logs_reader"],"full_name":"Grafana logs data source"}' \
    "$GRAFANA_READER_PASSWORD" | es_call PUT _security/user/grafana_reader
printf '{"password":"%s"}' "$KIBANA_SYSTEM_PASSWORD" | es_call POST _security/user/kibana_system/_password
echo "es-obs-init: users logstash_writer, kibana_reader, grafana_reader and the kibana_system password in place"
rm -f /tmp/curl-elastic.cfg
