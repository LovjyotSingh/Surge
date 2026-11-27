#!/bin/sh
# One-shot setup run by the kibana-init container (compose.observability.yaml) on every `compose up`, idempotent:
# imports saved-objects.ndjson into Kibana with overwrite, so the objects below exist exactly as that file says.
#
#   data view   logs-surge-* (id logs-surge, time field @timestamp): the daily indices Logstash writes
#   searches    "By trace ID", "By request ID", "Errors by service"
#               (columns service, level, traceId, requestId, message)
#
# It signs in as kibana_reader (docker/elasticsearch/init.sh: kibana_admin plus read on logs-surge-*), the user you
# sign in to Kibana with. A search you change in Kibana is reset on the next `up`: save your own under another name.
set -eu

# The password comes from its compose secret file into a shell variable that is never exported; curl reads it from
# a config file, so it is never on a command line.
secret_file=/run/secrets/env/KIBANA_READER_PASSWORD
password=$(tr -d '\r' < "$secret_file")
case "$password" in
    *[!A-Za-z0-9._~-]*)
        echo "kibana-init: KIBANA_READER_PASSWORD must be URL-safe (run docker/gen-secrets.sh)" >&2
        exit 1
        ;;
esac
if [ "${#password}" -lt 16 ]; then
    echo "kibana-init: KIBANA_READER_PASSWORD must be at least 16 characters (run docker/gen-secrets.sh)" >&2
    exit 1
fi

umask 077
printf 'user = "kibana_reader:%s"\n' "$password" > /tmp/curl-kibana.cfg
kibana=http://kibana:5601

# Kibana is healthy (compose waits for that) once it answers at all; /api/status with credentials is 200 once its
# plugins, and so the saved-objects API, are ready.
echo "kibana-init: waiting for Kibana"
attempt=0
until [ "$(curl -s -K /tmp/curl-kibana.cfg -o /dev/null -w '%{http_code}' "$kibana/api/status" || true)" = 200 ]; do
    attempt=$((attempt + 1))
    if [ "$attempt" -ge 90 ]; then
        echo "kibana-init: Kibana did not become ready" >&2
        exit 1
    fi
    sleep 2
done

curl -sS -K /tmp/curl-kibana.cfg -o /tmp/import.json -w '%{http_code}' \
    -H 'kbn-xsrf: kibana-init' -X POST "$kibana/api/saved_objects/_import?overwrite=true" \
    -F file=@/surge/saved-objects.ndjson > /tmp/import.status
status=$(cat /tmp/import.status)
if [ "$status" != 200 ] || ! grep -q '"success":true' /tmp/import.json; then
    echo "kibana-init: import failed (HTTP $status):" >&2
    cat /tmp/import.json >&2
    echo >&2
    exit 1
fi
rm -f /tmp/curl-kibana.cfg
echo "kibana-init: data view logs-surge-* and 3 saved searches in place"
