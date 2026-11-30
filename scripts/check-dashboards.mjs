// Checks the Grafana dashboards (docker/observability/grafana/dashboards/*.json), run by CI's web job:
//   node scripts/check-dashboards.mjs
// Fails on invalid JSON, on a data source whose uid is not one datasources.yml provisions, and on any metric name in
// a PromQL expression that is not listed in docker/observability/grafana/known-metrics.txt.
// Unit tests: scripts/check-dashboards.test.mjs (node --test scripts/).
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const grafana = join(root, "docker/observability/grafana");

// PromQL words that are not metric names (aggregation modifiers, set and bool operators, keywords).
const KEYWORDS = new Set([
  "by", "without", "on", "ignoring", "group_left", "group_right", "and", "or", "unless", "bool", "offset", "inf", "nan",
  "start", "end",
]);

// Blanks string literals (label values), so braces or words inside them are not read as PromQL.
function stripStrings(expr) {
  return expr.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`[^`]*`/g, '""');
}

/** The metric names a PromQL expression selects, without functions, label names, strings, numbers or keywords. */
export function extractMetrics(expr) {
  let s = stripStrings(String(expr));
  s = s.replace(/\$\{[^}]*\}|\$\w+/g, " "); // Grafana variables such as $__rate_interval
  s = s.replace(/\{[^{}]*\}/g, " "); // label matchers: names inside are labels, not metrics
  s = s.replace(/\[[^\]]*\]/g, " "); // range and subquery durations
  s = s.replace(/\b(?:by|without|on|ignoring|group_left|group_right)\s*\([^)]*\)/g, " "); // label lists
  const metrics = new Set();
  const identifier = /(?<![\w.:])[A-Za-z_:][\w:]*(?![\w:])/g;
  for (const m of s.matchAll(identifier)) {
    const name = m[0];
    const after = s.slice(m.index + name.length);
    if (/^\s*\(/.test(after)) continue; // a function call
    if (KEYWORDS.has(name.toLowerCase())) continue;
    metrics.add(name);
  }
  return [...metrics];
}

/** Every `expr` string and data source reference in a dashboard (panels, nested rows, targets). */
export function collect(node, found = { exprs: [], datasources: [] }) {
  if (Array.isArray(node)) {
    node.forEach((n) => collect(n, found));
  } else if (node && typeof node === "object") {
    for (const [key, value] of Object.entries(node)) {
      if (key === "datasource") found.datasources.push(value);
      else if (key === "expr" && typeof value === "string") found.exprs.push(value);
      else collect(value, found);
    }
  }
  return found;
}

/** Problems found in one parsed dashboard: [] when it is fine. */
export function checkDashboard(dashboard, knownMetrics, allowedUids) {
  const problems = [];
  const { exprs, datasources } = collect(dashboard);
  for (const ds of datasources) {
    const uid = ds && typeof ds === "object" ? ds.uid : undefined;
    if (!allowedUids.has(uid)) problems.push(`data source ${JSON.stringify(ds)} is not a provisioned uid`);
  }
  for (const expr of exprs) {
    for (const metric of extractMetrics(expr)) {
      if (!knownMetrics.has(metric)) problems.push(`unknown metric ${metric} in: ${expr}`);
    }
  }
  return problems;
}

export function loadList(text) {
  return new Set(
    text.split(/\r?\n/).map((l) => l.replace(/#.*/, "").trim()).filter(Boolean),
  );
}

function main() {
  const dir = join(grafana, "dashboards");
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".json")).sort() : [];
  if (files.length === 0) {
    console.error(`no dashboards found in ${dir}`);
    return 1;
  }
  const known = loadList(readFileSync(join(grafana, "known-metrics.txt"), "utf8"));
  const datasourcesYml = readFileSync(join(grafana, "provisioning/datasources/datasources.yml"), "utf8");
  const uids = new Set([...datasourcesYml.matchAll(/^\s*uid:\s*(\S+)/gm)].map((m) => m[1]));
  let failed = false;
  for (const file of files) {
    let dashboard;
    try {
      dashboard = JSON.parse(readFileSync(join(dir, file), "utf8"));
    } catch (e) {
      console.error(`${file}: invalid JSON: ${e.message}`);
      failed = true;
      continue;
    }
    const problems = checkDashboard(dashboard, known, uids);
    for (const p of problems) console.error(`${file}: ${p}`);
    if (problems.length) failed = true;
    else console.log(`${file}: ok (${collect(dashboard).exprs.length} queries)`);
  }
  return failed ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main());
