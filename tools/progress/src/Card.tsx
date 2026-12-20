import type { CSSProperties } from "react";
import type { Count, Feature } from "./types";

export type Relation = "need" | "usedBy" | null;

const pct = (c: Count) => (c.total ? Math.round((c.done / c.total) * 100) : 0);

function caption(f: Feature): string {
  if (f.status === "planned") return f.milestone === "later" ? "Sau" : f.milestone;
  if (f.status === "done") return "Xong";
  return `${f.overall.done}/${f.overall.total} mục`;
}

interface Props {
  f: Feature;
  selected: boolean;
  relation: Relation;
  faded: boolean;
  onClick: () => void;
}

export function Card({ f, selected, relation, faded, onClick }: Props) {
  const ratio = f.status === "done" ? 1 : f.overall.total ? f.overall.done / f.overall.total : 0;
  const cls = [
    "card",
    `layer-${f.layer}`,
    `st-${f.status}`,
    f.ready ? "ready" : "",
    selected ? "selected" : "",
    relation ? `rel-${relation}` : "",
    faded ? "faded" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const style = { "--pct": String(Math.round(ratio * 100)) } as CSSProperties;
  const twoBars = f.layer === "user" && f.status !== "planned";
  return (
    <button id={`f-${f.id}`} className={cls} style={style} onClick={onClick} aria-pressed={selected}>
      {relation && <span className="reltag">{relation === "need" ? "Cần có" : "Dùng bởi"}</span>}
      <span className="title">{f.name}</span>
      <span className="foot">
        <span>
          {f.id} · {caption(f)}
        </span>
        {f.mock && <span className="badge mock">API giả</span>}
        {f.ready && <span className="badge ready">Sẵn sàng</span>}
      </span>
      {f.status !== "planned" &&
        (twoBars ? (
          <span className="bars">
            <Bar label="Giao diện" c={f.ui} />
            <Bar label="Backend" c={f.be} />
          </span>
        ) : (
          <span className="bars">
            <Bar c={f.overall} />
          </span>
        ))}
    </button>
  );
}

function Bar({ label, c }: { label?: string; c: Count }) {
  if (!c.total) return label ? <span className="bar na">{label} –</span> : null;
  return (
    <span className="bar" title={`${label ?? "Tiến độ"}: ${c.done}/${c.total}`}>
      {label && <span className="bar-label">{label}</span>}
      <i>
        <b style={{ width: `${pct(c)}%` }} />
      </i>
    </span>
  );
}
