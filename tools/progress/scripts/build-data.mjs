// Usage: node scripts/build-data.mjs [--check]
// Reads docs/tasks/{backend,ui}.md and docs/features.yaml, writes public/progress.json.
// --check: print problems and exit 1 if there are any (also writes nothing).

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { compute } from "./lib/compute.mjs";
import { parseBackend, parseUi } from "./lib/parse.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../..");
const check = process.argv.includes("--check");

// Status is read from these two files only. The detailed task files (backend-llm.md,
// backend-cv-jd.md) hold specs, not progress, so they are not read.
const SOURCES = [
  { file: "docs/tasks/backend.md", parse: parseBackend },
  { file: "docs/tasks/ui.md", parse: parseUi },
];

const tasks = new Map();
const warnings = [];
for (const { file, parse } of SOURCES) {
  const parsed = parse(readFileSync(resolve(root, file), "utf8"), file);
  for (const [id, t] of parsed.tasks) {
    if (tasks.has(id)) warnings.push(`task ${id} appears twice`);
    tasks.set(id, t);
  }
  warnings.push(...parsed.warnings);
}

const doc = parseYaml(readFileSync(resolve(root, "docs/features.yaml"), "utf8"));
const features = doc?.features ?? [];
const out = compute({ tasks, features });

const problems = [
  ...warnings.map((w) => `warning: ${w}`),
  ...out.errors.map((e) => `error: ${e}`),
  ...out.orphans.map(
    (o) => `orphan: ${o.id} ${o.title} (${o.units.length}/${o.of} units in no feature) ${o.file}:${o.line}`,
  ),
];
for (const p of problems) console.error(p);

const data = {
  generatedAt: new Date().toISOString(),
  repoRoot: root,
  milestones: doc?.milestones ?? [],
  stages: doc?.stages ?? {},
  ...out,
};

if (check) {
  console.log(
    `${out.features.length} features, ${tasks.size} tasks, ${out.orphans.length} orphans, ${out.errors.length} errors`,
  );
  process.exit(problems.some((p) => !p.startsWith("warning")) ? 1 : 0);
}

mkdirSync(resolve(here, "../public"), { recursive: true });
writeFileSync(resolve(here, "../public/progress.json"), JSON.stringify(data, null, 1));
console.log(
  `progress.json: ${out.features.length} features, ${tasks.size} tasks, ${out.orphans.length} orphans, ${out.errors.length} errors`,
);
process.exit(out.errors.length ? 1 : 0);
