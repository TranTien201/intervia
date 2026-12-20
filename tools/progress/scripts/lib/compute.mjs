// Turns parsed tasks + docs/features.yaml into the data the UI draws.
//
// Rules (docs/features.yaml header explains them for people):
// - Progress is counted in units (ticked checkboxes).
// - A feature of layer `user` counts its own tasks AND the tasks of everything it `needs`
//   (transitively), so it only lights up fully when the backend it stands on is done too.
//   Other layers count their own tasks only.
// - status: planned (the feature has no tasks of its own yet) | todo | active | done.
//   `done` needs everything counted (own + needs for user features) to be done.
// - ready: not done, and every direct `needs` is done.
// - mock: a user feature whose UI units are all done while some backend unit is not
//   (it runs on the fake API).

import { parseRef } from "./parse.mjs";

const LAYERS = ["user", "system", "ops"];

const unitKey = (taskId, idx) => `${taskId}:${idx}`;
const isUi = (taskId) => taskId.startsWith("UI-");

function count(units) {
  const total = units.length;
  const done = units.filter((u) => u.done).length;
  return { done, total };
}

/**
 * @param {{ tasks: Map<string, import('./parse.mjs').Task>, features: any[] }} input
 */
export function compute({ tasks, features }) {
  const errors = [];
  const byId = new Map();

  for (const f of features) {
    if (!f || typeof f.id !== "string") {
      errors.push("a feature without an id");
      continue;
    }
    if (byId.has(f.id)) errors.push(`duplicate feature id ${f.id}`);
    byId.set(f.id, f);
    if (!LAYERS.includes(f.layer)) errors.push(`${f.id}: layer must be one of ${LAYERS.join("|")}`);
    if (!f.name) errors.push(`${f.id}: missing name`);
    if (!f.milestone) errors.push(`${f.id}: missing milestone`);
    if (!Array.isArray(f.pos) || f.pos.length !== 2) errors.push(`${f.id}: pos must be [col, row]`);
  }

  // Own units per feature (deduplicated), plus which units are covered by any feature.
  const covered = new Set();
  const ownUnits = new Map();
  const ownTasks = new Map();
  for (const f of byId.values()) {
    const units = new Map();
    const taskList = [];
    for (const ref of f.tasks ?? []) {
      const r = parseRef(ref);
      if ("error" in r) {
        errors.push(`${f.id}: ${r.error}`);
        continue;
      }
      const task = tasks.get(r.id);
      if (!task) {
        errors.push(`${f.id}: unknown task ${r.id}`);
        continue;
      }
      const wanted = r.indexes ?? task.units.map((_, i) => i + 1);
      const picked = [];
      for (const idx of wanted) {
        const unit = task.units[idx - 1];
        if (!unit) {
          errors.push(`${f.id}: ${r.id} has no unit ${idx} (it has ${task.units.length})`);
          continue;
        }
        const key = unitKey(task.id, idx);
        units.set(key, { key, taskId: task.id, idx, ...unit });
        covered.add(key);
        picked.push({ idx, text: unit.text, done: unit.done, line: unit.line });
      }
      taskList.push({
        id: task.id,
        title: task.title,
        file: task.file,
        line: task.line,
        whole: r.indexes === null,
        units: picked,
        ...count(picked),
      });
    }
    ownUnits.set(f.id, units);
    ownTasks.set(f.id, taskList);
  }

  // `needs` must point at real features; closure for user features.
  for (const f of byId.values()) {
    for (const n of f.needs ?? []) {
      if (!byId.has(n)) errors.push(`${f.id}: needs unknown feature ${n}`);
      else if (n === f.id) errors.push(`${f.id}: needs itself`);
    }
  }
  const closure = (id, seen = new Set()) => {
    for (const n of byId.get(id)?.needs ?? []) {
      if (!byId.has(n) || seen.has(n)) continue;
      seen.add(n);
      closure(n, seen);
    }
    return seen;
  };
  for (const f of byId.values()) {
    if (closure(f.id).has(f.id)) errors.push(`${f.id}: circular needs`);
  }

  const result = new Map();
  for (const f of byId.values()) {
    const all = new Map(ownUnits.get(f.id));
    if (f.layer === "user") {
      for (const n of closure(f.id)) for (const [k, u] of ownUnits.get(n) ?? []) all.set(k, u);
    }
    const allUnits = [...all.values()];
    const overall = count(allUnits);
    const ui = count(allUnits.filter((u) => isUi(u.taskId)));
    const be = count(allUnits.filter((u) => !isUi(u.taskId)));
    // Lighting follows the feature's OWN tasks: finished foundations alone must not make a
    // feature with nothing built glow. The bars (overall/ui/be) still include the foundations.
    const own = count([...ownUnits.get(f.id).values()]);
    let status = "planned";
    if (own.total > 0) {
      if (overall.done === overall.total) status = "done";
      else status = own.done === 0 ? "todo" : "active";
    }
    result.set(f.id, {
      id: f.id,
      name: f.name,
      layer: f.layer,
      milestone: f.milestone,
      group: f.group ?? null,
      note: f.note ?? null,
      pos: f.pos,
      next: f.next ?? [],
      needs: f.needs ?? [],
      usedBy: [],
      tasks: ownTasks.get(f.id),
      overall,
      ui,
      be,
      status,
      ready: false,
      mock: false,
    });
  }
  for (const f of result.values()) {
    for (const n of f.needs) result.get(n)?.usedBy.push(f.id);
    for (const n of f.next) if (!byId.has(n)) errors.push(`${f.id}: next points to unknown ${n}`);
  }
  for (const f of result.values()) {
    f.ready = f.status !== "done" && f.status !== "planned" && f.needs.every((n) => result.get(n)?.status === "done");
    f.mock = f.layer === "user" && f.ui.total > 0 && f.ui.done === f.ui.total && f.be.total > 0 && f.be.done < f.be.total;
  }

  // Units in the checklists that no feature points at.
  const orphans = [];
  for (const task of tasks.values()) {
    const missing = task.units.map((u, i) => ({ u, idx: i + 1 })).filter(({ idx }) => !covered.has(unitKey(task.id, idx)));
    if (missing.length) {
      orphans.push({
        id: task.id,
        title: task.title,
        file: task.file,
        line: task.line,
        units: missing.map(({ idx }) => idx),
        of: task.units.length,
      });
    }
  }

  // Overall numbers per milestone (units counted once even when several features share them).
  const summary = {};
  for (const f of byId.values()) {
    const bucket = (summary[f.milestone] ??= { units: new Map(), features: 0, doneFeatures: 0 });
    bucket.features += 1;
    if (result.get(f.id).status === "done") bucket.doneFeatures += 1;
    for (const [k, u] of ownUnits.get(f.id)) bucket.units.set(k, u);
  }
  const summaryOut = {};
  for (const [m, b] of Object.entries(summary)) {
    summaryOut[m] = { ...count([...b.units.values()]), features: b.features, doneFeatures: b.doneFeatures };
  }

  return { features: [...result.values()], orphans, errors, summary: summaryOut };
}
