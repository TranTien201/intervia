export type Layer = "user" | "system" | "ops";
export type Status = "planned" | "todo" | "active" | "done";

export interface Count {
  done: number;
  total: number;
}

export interface UnitView {
  idx: number;
  text: string;
  done: boolean;
  line: number;
}

export interface TaskView extends Count {
  id: string;
  title: string;
  file: string;
  line: number;
  whole: boolean;
  units: UnitView[];
}

export interface Feature {
  id: string;
  name: string;
  layer: Layer;
  milestone: string;
  group: string | null;
  note: string | null;
  pos: [number, number];
  next: string[];
  needs: string[];
  usedBy: string[];
  tasks: TaskView[];
  overall: Count;
  ui: Count;
  be: Count;
  status: Status;
  ready: boolean;
  mock: boolean;
}

export interface Orphan {
  id: string;
  title: string;
  file: string;
  line: number;
  units: number[];
  of: number;
}

export interface Progress {
  generatedAt: string;
  repoRoot: string;
  milestones: { id: string; label: string }[];
  stages: Partial<Record<Layer, string[]>>;
  features: Feature[];
  orphans: Orphan[];
  errors: string[];
  summary: Record<string, Count & { features: number; doneFeatures: number }>;
}
