// Reads the task checklists (docs/tasks/backend.md, docs/tasks/ui.md) into a flat map of
// tasks. Markdown stays the single source of truth; this only reads it.
//
// A *task* is:
//   backend.md  `- [ ] BE-2.2. Title`      one checkbox = one unit (the task itself)
//               `## BE-5. Title`           a section with no BE-x.y lines: its checkboxes are units
//   ui.md       `### UI-4.1 Title`         its checkboxes are the units
//               `## UI-8. Title`           a section with no `###`: its checkboxes are units
// A *unit* is the smallest thing that can be ticked; progress is counted in units.

const BOX = /^\s*- \[( |x|X)\]\s+(.*)$/;

/** @typedef {{ text: string, done: boolean, line: number }} Unit */
/** @typedef {{ id: string, title: string, file: string, line: number, units: Unit[] }} Task */

function boxState(mark) {
  return mark !== " ";
}

function stripFences(lines) {
  let inFence = false;
  return lines.map((raw) => {
    if (/^\s*```/.test(raw)) {
      inFence = !inFence;
      return "";
    }
    return inFence ? "" : raw;
  });
}

/**
 * @param {string} text
 * @param {string} file path shown in the UI, relative to the repo root
 * @returns {{ tasks: Map<string, Task>, warnings: string[] }}
 */
export function parseBackend(text, file) {
  const lines = stripFences(text.split("\n"));
  const tasks = new Map();
  const warnings = [];
  const sections = [];
  let section = null;

  lines.forEach((raw, i) => {
    const line = i + 1;
    let m = raw.match(/^## (BE-\d+)\.\s+(.*)$/);
    if (m) {
      section = { id: m[1], title: m[2].trim(), line, items: [], hasSub: false };
      sections.push(section);
      return;
    }
    if (!section) return;
    m = raw.match(/^- \[( |x|X)\]\s+(BE-\d+\.\d+)\.\s+(.*)$/);
    if (m) {
      section.hasSub = true;
      const title = m[3].trim();
      tasks.set(m[2], {
        id: m[2],
        title,
        file,
        line,
        units: [{ text: title, done: boxState(m[1]), line }],
      });
      return;
    }
    m = raw.match(/^- \[( |x|X)\]\s+(.*)$/);
    if (m) section.items.push({ text: m[2].trim(), done: boxState(m[1]), line });
  });

  for (const s of sections) {
    if (s.hasSub) {
      if (s.items.length) {
        warnings.push(
          `${file}:${s.line} ${s.id} has both BE-x.y tasks and ${s.items.length} loose checkboxes; the loose ones are ignored`,
        );
      }
    } else if (s.items.length) {
      tasks.set(s.id, { id: s.id, title: s.title, file, line: s.line, units: s.items });
    }
  }
  return { tasks, warnings };
}

/**
 * @param {string} text
 * @param {string} file
 * @returns {{ tasks: Map<string, Task>, warnings: string[] }}
 */
export function parseUi(text, file) {
  const lines = stripFences(text.split("\n"));
  const tasks = new Map();
  const warnings = [];
  const sections = [];
  let section = null;
  let task = null;

  lines.forEach((raw, i) => {
    const line = i + 1;
    let m = raw.match(/^## (UI-\d+)\.\s+(.*)$/);
    if (m) {
      section = { id: m[1], title: m[2].trim(), line, items: [], hasSub: false };
      sections.push(section);
      task = null;
      return;
    }
    if (!section) return;
    m = raw.match(/^### (UI-\d+\.\d+)\s+(.*)$/);
    if (m) {
      section.hasSub = true;
      task = { id: m[1], title: m[2].trim(), file, line, units: [] };
      tasks.set(m[1], task);
      return;
    }
    m = raw.match(BOX);
    if (m) {
      const unit = { text: m[2].trim(), done: boxState(m[1]), line };
      if (task) task.units.push(unit);
      else section.items.push(unit);
    }
  });

  for (const s of sections) {
    if (s.hasSub) {
      if (s.items.length) {
        warnings.push(
          `${file}:${s.line} ${s.id} has both ### tasks and ${s.items.length} checkboxes before them; those are ignored`,
        );
      }
    } else if (s.items.length) {
      tasks.set(s.id, { id: s.id, title: s.title, file, line: s.line, units: s.items });
    }
  }
  // A ### heading without any checkbox is not a task we can measure.
  for (const [id, t] of tasks) if (t.units.length === 0) tasks.delete(id);
  return { tasks, warnings };
}

/**
 * Task reference used by features.yaml: `BE-2.2`, `BE-5:1-3` (units 1 to 3, 1-based),
 * `BE-1:1,3-4`.
 * @returns {{ id: string, indexes: number[] | null } | { error: string }}
 */
export function parseRef(ref) {
  const m = String(ref)
    .trim()
    .match(/^((?:BE|UI)-\d+(?:\.\d+)?)(?::([\d,\-\s]+))?$/);
  if (!m) return { error: `bad task reference "${ref}"` };
  if (!m[2]) return { id: m[1], indexes: null };
  const indexes = [];
  for (const part of m[2].split(",")) {
    const r = part.trim().match(/^(\d+)(?:-(\d+))?$/);
    if (!r) return { error: `bad unit selector in "${ref}"` };
    const from = Number(r[1]);
    const to = r[2] ? Number(r[2]) : from;
    if (to < from || from < 1) return { error: `bad unit range in "${ref}"` };
    for (let k = from; k <= to; k++) indexes.push(k);
  }
  return { id: m[1], indexes };
}
