import assert from "node:assert/strict";
import { test } from "node:test";
import { compute } from "./lib/compute.mjs";
import { parseBackend, parseRef, parseUi } from "./lib/parse.mjs";

const BE = `# Task
## BE-0. Khung
- [x] one
- [ ] two
## BE-2. Library
- [x] BE-2.1. Schema
  - detail
- [ ] BE-2.2. API
\`\`\`
- [ ] inside a fence is ignored
\`\`\`
`;

const UI = `# Task
## UI-1. Frame
### UI-1.1 Create
- [x] a
  - [ ] nested b
### UI-1.2 Empty heading
## UI-8. Welcome
- [x] only
`;

test("backend: sections without sub-ids become tasks, BE-x.y lines are one unit", () => {
  const { tasks } = parseBackend(BE, "be.md");
  assert.deepEqual([...tasks.keys()], ["BE-2.1", "BE-2.2", "BE-0"]);
  assert.equal(tasks.get("BE-0").units.length, 2);
  assert.equal(tasks.get("BE-2.1").units[0].done, true);
  assert.equal(tasks.get("BE-2.2").units[0].done, false);
});

test("ui: ### tasks own their checkboxes (nested too); empty headings are dropped", () => {
  const { tasks } = parseUi(UI, "ui.md");
  assert.deepEqual([...tasks.keys()].sort(), ["UI-1.1", "UI-8"]);
  assert.equal(tasks.get("UI-1.1").units.length, 2);
  assert.equal(tasks.get("UI-8").units[0].done, true);
});

test("refs: ids, ranges, lists, errors", () => {
  assert.deepEqual(parseRef("BE-2.2"), { id: "BE-2.2", indexes: null });
  assert.deepEqual(parseRef("BE-1:1,3-4"), { id: "BE-1", indexes: [1, 3, 4] });
  assert.ok("error" in parseRef("XX-1"));
  assert.ok("error" in parseRef("BE-1:4-2"));
});

function run(features) {
  const be = parseBackend(BE, "be.md").tasks;
  const ui = parseUi(UI, "ui.md").tasks;
  return compute({ tasks: new Map([...be, ...ui]), features });
}
const base = { milestone: "MVP-1", pos: [0, 0] };

test("compute: status, user features count their needs, orphans and errors", () => {
  const out = run([
    { ...base, id: "S-1", name: "s", layer: "system", tasks: ["BE-2.1"] },
    { ...base, id: "S-2", name: "s2", layer: "system", tasks: ["BE-2.2"], needs: ["S-1"] },
    { ...base, id: "U-1", name: "u", layer: "user", tasks: ["UI-8"], needs: ["S-2"] },
    { ...base, id: "U-2", name: "ghost", layer: "user", needs: ["S-1"] },
  ]);
  const f = Object.fromEntries(out.features.map((x) => [x.id, x]));
  assert.equal(f["S-1"].status, "done");
  assert.equal(f["S-2"].status, "todo");
  assert.equal(f["S-2"].ready, true);
  assert.equal(f["U-1"].status, "active"); // own UI done, backend (S-2) not
  assert.equal(f["U-1"].mock, true);
  assert.equal(f["U-2"].status, "planned"); // no own tasks, needs do not light it
  assert.deepEqual(out.orphans.map((o) => o.id).sort(), ["BE-0", "UI-1.1"]);
  assert.deepEqual(out.errors, []);
});

test("compute: bad references are errors", () => {
  const out = run([
    { ...base, id: "A", name: "a", layer: "system", tasks: ["BE-9.9", "BE-0:7"], needs: ["Z"] },
  ]);
  assert.ok(out.errors.some((e) => e.includes("unknown task BE-9.9")));
  assert.ok(out.errors.some((e) => e.includes("no unit 7")));
  assert.ok(out.errors.some((e) => e.includes("unknown feature Z")));
});
