import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { Card, type Relation } from "./Card";
import { Panel } from "./Panel";
import { LAYERS } from "./status";
import type { Feature, Layer, Progress } from "./types";

type View = "journey" | "milestone";

function useProgress() {
  const [data, setData] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    fetch(`/progress.json?t=${Date.now()}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d: Progress) => {
        setData(d);
        setError(null);
      })
      .catch((e: Error) => setError(`Không đọc được progress.json (${e.message}). Chạy "make progress" trước.`));
  }, []);
  useEffect(load, [load]);
  return { data, error, reload: load };
}

const countDone = (list: Feature[]) => list.filter((f) => f.status === "done").length;

export function App() {
  const { data, error, reload } = useProgress();
  const [view, setView] = useState<View>("journey");
  const [selected, setSelected] = useState<string | null>(null);
  const [onlyRelated, setOnlyRelated] = useState(false);

  const byId = useMemo(() => new Map((data?.features ?? []).map((f) => [f.id, f])), [data]);
  const sel = selected ? byId.get(selected) : undefined;

  const relation = useMemo(() => {
    const m = new Map<string, Relation>();
    if (sel) {
      for (const n of sel.needs) m.set(n, "need");
      for (const n of sel.usedBy) m.set(n, "usedBy");
    }
    return m;
  }, [sel]);

  // Bring the feature into view when it was picked from the side panel.
  useEffect(() => {
    if (selected) document.getElementById(`f-${selected}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [selected]);

  if (error) return <div className="state error">{error}</div>;
  if (!data) return <div className="state">Đang tải…</div>;

  const pick = (id: string) => {
    if (selected === id) {
      setSelected(null);
      setOnlyRelated(false);
    } else setSelected(id);
  };
  const clear = () => {
    setSelected(null);
    setOnlyRelated(false);
  };

  const visible = (f: Feature) => !(onlyRelated && sel) || f.id === sel.id || relation.has(f.id);
  const renderCard = (f: Feature) => (
    <Card
      key={f.id}
      f={f}
      selected={f.id === selected}
      relation={relation.get(f.id) ?? null}
      faded={!!sel && !onlyRelated && f.id !== selected && !relation.has(f.id)}
      onClick={() => pick(f.id)}
    />
  );

  const m1 = data.summary["MVP-1"];
  const m1pct = m1?.total ? Math.round((m1.done / m1.total) * 100) : 0;
  const issues = data.errors.length + data.orphans.length;

  return (
    <div className="app">
      <header>
        <div className="top">
          <div className="brand">
            <h1>Intervia · Bản đồ chức năng</h1>
            <span className="stamp">cập nhật {new Date(data.generatedAt).toLocaleString("vi-VN")}</span>
          </div>
          {m1 && (
            <div className="overall" title="Mọi mục có ô tick của các chức năng thuộc MVP-1, mỗi mục tính một lần">
              <div className="overall-top">
                <strong>MVP-1</strong>
                <span>
                  {m1.done}/{m1.total} mục ({m1pct}%) · {m1.doneFeatures}/{m1.features} chức năng xong
                </span>
              </div>
              <i>
                <b style={{ width: `${m1pct}%` }} />
              </i>
            </div>
          )}
          <div className="controls">
            <div className="seg" role="tablist">
              <button className={view === "journey" ? "on" : ""} onClick={() => setView("journey")}>
                Hành trình
              </button>
              <button className={view === "milestone" ? "on" : ""} onClick={() => setView("milestone")}>
                Theo mốc
              </button>
            </div>
            <button className="ghost" onClick={reload} title="Đọc lại progress.json (chạy make progress trước)">
              Làm mới
            </button>
            {issues > 0 && (
              <span
                className="issues"
                title={[...data.errors, ...data.orphans.map((o) => `Task mồ côi: ${o.id} ${o.title}`)].join("\n")}
              >
                ⚠ {issues} vấn đề dữ liệu
              </span>
            )}
          </div>
        </div>
        <div className="legend">
          <span><i className="lg done" /> Xong</span>
          <span><i className="lg active" /> Đang làm</span>
          <span><i className="lg todo" /> Chưa làm</span>
          <span><i className="lg planned" /> Chưa có task</span>
          <span><i className="lg ready" /> Sẵn sàng làm</span>
          <span><b className="badge mock">API giả</b> Giao diện xong, backend chưa</span>
        </div>
      </header>

      <div className="body">
        <main>
          {view === "journey" ? (
            LAYERS.map((layer) => (
              <LayerSection key={layer.id} layer={layer} features={data.features.filter((f) => f.layer === layer.id)}>
                <Stages
                  layer={layer.id}
                  names={data.stages[layer.id] ?? []}
                  features={data.features.filter((f) => f.layer === layer.id && visible(f))}
                  render={renderCard}
                />
              </LayerSection>
            ))
          ) : (
            data.milestones.map((m) => {
              const inM = data.features.filter((f) => f.milestone === m.id);
              if (!inM.length) return null;
              const sum = data.summary[m.id];
              return (
                <section key={m.id} className="milestone">
                  <h2 className="m-title">
                    {m.label}
                    <span>
                      {countDone(inM)}/{inM.length} chức năng xong
                      {sum?.total ? ` · ${sum.done}/${sum.total} mục` : ""}
                    </span>
                  </h2>
                  {LAYERS.map((layer) => {
                    const list = inM.filter((f) => f.layer === layer.id && visible(f));
                    if (!list.length) return null;
                    return (
                      <div key={layer.id} className={`m-layer layer-${layer.id}`}>
                        <h3>{layer.label}</h3>
                        <div className="cards">{list.map(renderCard)}</div>
                      </div>
                    );
                  })}
                </section>
              );
            })
          )}
        </main>

        {sel && (
          <Panel
            data={data}
            feature={sel}
            byId={byId}
            onSelect={setSelected}
            onClose={clear}
            onlyRelated={onlyRelated}
            onToggleOnlyRelated={() => setOnlyRelated((v) => !v)}
          />
        )}
      </div>
    </div>
  );
}

function LayerSection({
  layer,
  features,
  children,
}: {
  layer: { id: Layer; label: string; hint: string };
  features: Feature[];
  children: ReactNode;
}) {
  const withTasks = features.filter((f) => f.status !== "planned").length;
  return (
    <section className={`lane layer-${layer.id}`}>
      <h2>
        {layer.label}
        <span className="lane-count">
          {countDone(features)}/{features.length} xong
          {withTasks < features.length ? ` · ${features.length - withTasks} chưa có task` : ""}
        </span>
      </h2>
      <p className="lane-hint">{layer.hint}</p>
      {children}
    </section>
  );
}

/** One block per stage (column in features.yaml), wrapping to the screen width. */
function Stages({
  layer,
  names,
  features,
  render,
}: {
  layer: Layer;
  names: string[];
  features: Feature[];
  render: (f: Feature) => ReactNode;
}) {
  const cols = [...new Set(features.map((f) => f.pos[0]))].sort((a, b) => a - b);
  const inCol = (c: number) => features.filter((f) => f.pos[0] === c).sort((a, b) => a.pos[1] - b.pos[1]);
  // Every stage spans the same number of grid rows (header + tallest stack + spacer) and uses
  // `subgrid`, so cards in the same row of the same line of stages are as tall as the tallest.
  const rows = 2 + Math.max(1, ...cols.map((c) => inCol(c).length));
  return (
    <div className="stages" style={{ "--rows": rows } as CSSProperties}>
      {cols.map((c) => (
        <div key={c} className="stage">
          <h3>
            {layer === "user" && <span className="stage-no">{c + 1}</span>}
            {names[c] ?? `Nhóm ${c + 1}`}
          </h3>
          {inCol(c).map(render)}
          <div className="stage-end" style={{ gridRow: rows }} />
        </div>
      ))}
    </div>
  );
}
