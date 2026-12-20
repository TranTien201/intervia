import type { ReactNode } from "react";
import { LAYERS, STATUS_LABEL } from "./status";
import type { Feature, Progress, TaskView } from "./types";

const clean = (s: string) => s.replace(/\*\*/g, "").replace(/`/g, "");

interface Props {
  data: Progress;
  feature: Feature;
  byId: Map<string, Feature>;
  onSelect: (id: string) => void;
  onClose: () => void;
  onlyRelated: boolean;
  onToggleOnlyRelated: () => void;
}

export function Panel({ data, feature: f, byId, onSelect, onClose, onlyRelated, onToggleOnlyRelated }: Props) {
  const layer = LAYERS.find((l) => l.id === f.layer)!;
  const mile = data.milestones.find((m) => m.id === f.milestone)?.label ?? f.milestone;
  const next = nextTasks(f, byId);
  return (
    <aside className="panel">
      <button className="close" onClick={onClose} aria-label="Đóng">
        ×
      </button>
      <div className="panel-id">
        {f.id} · {layer.label} · {mile}
      </div>
      <h2>{f.name}</h2>
      <div className="panel-status">
        <span className={`pill st-${f.status}`}>{STATUS_LABEL[f.status]}</span>
        {f.mock && <span className="badge mock">Chạy bằng API giả</span>}
        {f.ready && <span className="badge ready">Sẵn sàng làm</span>}
      </div>
      {f.note && <p className="note">{f.note}</p>}
      {(f.needs.length > 0 || f.usedBy.length > 0) && (
        <button className="ghost focus-btn" onClick={onToggleOnlyRelated}>
          {onlyRelated ? "Hiện lại tất cả chức năng" : "Chỉ hiện các chức năng liên quan"}
        </button>
      )}

      {f.status !== "planned" && (
        <div className="stats">
          <Stat label="Tổng" c={f.overall} />
          {f.layer === "user" && (
            <>
              <Stat label="Giao diện" c={f.ui} />
              <Stat label="Backend (gồm phần nền)" c={f.be} />
            </>
          )}
        </div>
      )}

      {f.needs.length > 0 && (
        <Section title="Cần có">
          <Chips ids={f.needs} byId={byId} onSelect={onSelect} />
        </Section>
      )}
      {f.usedBy.length > 0 && (
        <Section title="Được dùng bởi">
          <Chips ids={f.usedBy} byId={byId} onSelect={onSelect} />
        </Section>
      )}

      {next && (
        <Section title="Việc tiếp theo">
          <div className="next">
            {next.task.id} · {clean(next.task.title)}
            {next.from !== f.id && <em> (thuộc {byId.get(next.from)?.name})</em>}
          </div>
        </Section>
      )}

      <Section title={f.tasks.length ? `Task của chức năng này (${f.tasks.length})` : "Task"}>
        {f.tasks.length === 0 && (
          <p className="muted">Chưa có task nào gắn vào chức năng này. Thêm task vào docs/tasks rồi gắn vào docs/features.yaml.</p>
        )}
        {f.tasks.map((t) => (
          <Task key={t.id} t={t} root={data.repoRoot} />
        ))}
      </Section>
    </aside>
  );
}

/** First unfinished task of the feature itself, else of the first unfinished thing it needs. */
function nextTasks(f: Feature, byId: Map<string, Feature>): { task: TaskView; from: string } | null {
  const mine = f.tasks.find((t) => t.done < t.total);
  if (mine) return { task: mine, from: f.id };
  for (const n of f.needs) {
    const nf = byId.get(n);
    const t = nf?.tasks.find((x) => x.done < x.total);
    if (nf && t) return { task: t, from: nf.id };
  }
  return null;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function Stat({ label, c }: { label: string; c: { done: number; total: number } }) {
  const p = c.total ? Math.round((c.done / c.total) * 100) : 0;
  return (
    <div className="stat">
      <div className="stat-top">
        <span>{label}</span>
        <span>{c.total ? `${c.done}/${c.total} · ${p}%` : "không có"}</span>
      </div>
      <i>
        <b style={{ width: `${p}%` }} />
      </i>
    </div>
  );
}

function Chips({ ids, byId, onSelect }: { ids: string[]; byId: Map<string, Feature>; onSelect: (id: string) => void }) {
  return (
    <div className="chips">
      {ids.map((id) => {
        const n = byId.get(id);
        if (!n) return null;
        return (
          <button key={id} className={`chip st-${n.status}`} onClick={() => onSelect(id)} title={STATUS_LABEL[n.status]}>
            <span className="dot" />
            {n.name}
          </button>
        );
      })}
    </div>
  );
}

function Task({ t, root }: { t: TaskView; root: string }) {
  const done = t.done === t.total;
  return (
    <details className={`task ${done ? "task-done" : ""}`} open={!done && t.units.length > 1}>
      <summary>
        <span className="tick">{done ? "✓" : t.done > 0 ? "◐" : "○"}</span>
        <span className="task-id">{t.id}</span>
        <span className="task-title">{clean(t.title)}</span>
        <span className="task-count">
          {t.done}/{t.total}
        </span>
      </summary>
      {!t.whole && <div className="muted small">Chỉ tính các mục {t.units.map((u) => u.idx).join(", ")} của task này.</div>}
      {t.units.length > 1 || t.units[0]?.text !== t.title ? (
        <ul>
          {t.units.map((u) => (
            <li key={u.idx} className={u.done ? "u-done" : ""}>
              <span className="tick">{u.done ? "✓" : "○"}</span>
              <span>{clean(u.text)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <a className="src" href={`vscode://file${root}/${t.file}:${t.line}`}>
        {t.file}:{t.line}
      </a>
    </details>
  );
}
