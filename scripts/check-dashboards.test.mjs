import { test } from "node:test";
import assert from "node:assert/strict";
import { extractMetrics, checkDashboard, loadList } from "./check-dashboards.mjs";

test("a correct expression yields only its metric", () => {
  assert.deepEqual(
    extractMetrics('histogram_quantile(0.95, sum by (le, outcome) (rate(checkout_latency_seconds_bucket[$__rate_interval])))'),
    ["checkout_latency_seconds_bucket"],
  );
});

test("label names, label values and strings are not metrics", () => {
  assert.deepEqual(
    extractMetrics('sum by (service) (rate(http_server_requests_seconds_count{status=~"5..",uri!~"/actuator/.*",service="gateway"}[1m]))'),
    ["http_server_requests_seconds_count"],
  );
  assert.deepEqual(extractMetrics('resilience4j_circuitbreaker_state{name="payment",state="open"} == 1'), [
    "resilience4j_circuitbreaker_state",
  ]);
});

test("two metrics in a ratio, bare selectors, numbers and keywords", () => {
  assert.deepEqual(
    extractMetrics("sum(rate(a_total[1m])) / ignoring(x) sum(rate(b_total[1m])) > bool 0.05 or vector(0)").sort(),
    ["a_total", "b_total"],
  );
  assert.deepEqual(extractMetrics("seats_oversold"), ["seats_oversold"]);
  assert.deepEqual(extractMetrics("outbox_backlog * 1e3"), ["outbox_backlog"]);
});

const known = loadList("# comment\nholds_created_total\n");
const uids = new Set(["prometheus"]);
const dash = (expr, uid = "prometheus") => ({
  panels: [{ datasource: { type: "prometheus", uid }, targets: [{ datasource: { uid }, expr }] }],
});

test("a known metric passes", () => {
  assert.deepEqual(checkDashboard(dash("sum(rate(holds_created_total[1m]))"), known, uids), []);
});

test("an unknown metric fails", () => {
  const problems = checkDashboard(dash("rate(holds_created_totl[1m])"), known, uids);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /unknown metric holds_created_totl/);
});

test("a label name is not taken for an unknown metric", () => {
  assert.deepEqual(checkDashboard(dash('sum by (reason) (rate(holds_created_total{reason="x"}[1m]))'), known, uids), []);
});

test("an unprovisioned data source uid fails", () => {
  assert.ok(checkDashboard(dash("holds_created_total", "other"), known, uids).length > 0);
});
