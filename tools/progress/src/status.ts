import type { Layer } from "./types";

export const STATUS_LABEL = {
  planned: "Chưa có task",
  todo: "Chưa làm",
  active: "Đang làm",
  done: "Xong",
} as const;

export const LAYERS: { id: Layer; label: string; hint: string }[] = [
  { id: "user", label: "Chức năng người dùng", hint: "Những gì người dùng làm được, theo thứ tự hành trình" },
  { id: "system", label: "Chức năng hệ thống", hint: "Năng lực bên trong: backend, AI, khung web" },
  { id: "ops", label: "Vận hành", hint: "CI/CD, giám sát, sao lưu, bảo mật" },
];
