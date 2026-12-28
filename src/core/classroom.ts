import type { ClassRoom, Column, Rules } from "./types";
import type { Roster } from "./roster";
import { makeSession, sortSessions } from "./roster";
import { newId, plain } from "./util";

export const makeColumn = (name: string, weight: number, kind: Column["kind"] = "manual"): Column => ({
  id: newId(),
  name,
  weight,
  max: 10,
  kind,
  parts: [],
  missingAsZero: false,
});

export const defaultRules = (): Rules => ({
  base: 10,
  absent: 1,
  excused: 0,
  freeAbsences: 1,
  latePerAbsence: 2,
  lateRemainder: "ignore",
  warnAt: 3,
  bonusTargets: [],
  decimals: 1,
});

export interface NewClass {
  name: string;
  code: string;
  term: string;
  roster: Roster | null;
  columns: Column[];
  rules: Rules;
  kind?: string;
}

export function createClass(n: NewClass): ClassRoom {
  // Bản riêng của lớp: dữ liệu từ giao diện có thể đã bị immer đóng băng.
  const { columns, rules } = JSON.parse(JSON.stringify({ columns: n.columns, rules: n.rules })) as ClassRoom;
  const c: ClassRoom = {
    version: 2,
    archived: false,
    id: newId(),
    name: n.name.trim(),
    code: n.code.trim(),
    term: n.term.trim(),
    createdAt: new Date().toISOString(),
    students: (n.roster?.students ?? []).map((s) => ({ ...s, status: "active" as const })),
    sessions: (n.roster?.sessions ?? []).map((s) => makeSession(s.date, s.time)),
    marks: {},
    bonuses: [],
    columns,
    grades: {},
    rules,
    exports: [],
  };
  if (n.kind) c.kind = n.kind;
  sortSessions(c);
  cleanTargets(c);
  return c;
}

/** Chép cột điểm và quy định từ lớp khác, bỏ dữ liệu đã chốt. */
export function copyConfig(from: ClassRoom): { columns: Column[]; rules: Rules } {
  const { columns, rules } = JSON.parse(JSON.stringify({ columns: from.columns, rules: from.rules })) as ClassRoom;
  for (const c of columns) delete c.lock;
  return { columns, rules };
}

/** Bỏ các cột nhận điểm cộng không còn tồn tại. */
export function cleanTargets(c: { columns: Column[]; rules: Rules }) {
  const ids = new Set(c.columns.map((x) => x.id));
  c.rules.bonusTargets = c.rules.bonusTargets.filter((t) => ids.has(t.columnId));
}

function isClassRoom(x: unknown): x is ClassRoom {
  const c = x as ClassRoom;
  return (
    !!c &&
    c.version === 2 &&
    typeof c.id === "string" &&
    typeof c.name === "string" &&
    [c.students, c.sessions, c.bonuses, c.columns, c.exports].every(Array.isArray) &&
    [c.marks, c.grades, c.rules].every((o) => !!o && typeof o === "object")
  );
}

/** Bản 0.1 miễn trừ theo buổi của lớp; từ bản 0.2 miễn theo số lần nghỉ của từng sinh viên. */
function migrate(x: unknown): unknown {
  const old = x as { version?: number; rules?: object; sessions?: { exempt?: boolean }[] } | null;
  if (old?.version !== 1 || !old.rules || !Array.isArray(old.sessions)) return x;
  return {
    ...old,
    version: 2,
    archived: false,
    rules: { ...old.rules, freeAbsences: old.sessions.some((s) => s.exempt) ? 1 : 0 },
    sessions: old.sessions.map(({ exempt: _, ...s }) => s),
  };
}

/** Đọc dữ liệu một lớp, chuyển đổi nếu là bản cũ. null = không hợp lệ. */
export function readClass(text: string): ClassRoom | null {
  try {
    const x = migrate(JSON.parse(text));
    return isClassRoom(x) ? x : null;
  } catch {
    return null;
  }
}

const FORMAT = "quan-ly-lop-hoc";

/** Nội dung file .qll. Phần đầu cho biết loại file, để ứng dụng khác nhận ra được. */
export const toQll = (classes: ClassRoom[]) =>
  JSON.stringify({ format: FORMAT, formatVersion: 1, exportedAt: new Date().toISOString(), classes });

/** Đọc file .qll, và cả file .json do bản 0.1 lưu ra. null = không hợp lệ. */
export function fromQll(text: string): ClassRoom[] | null {
  try {
    const x = JSON.parse(text) as { format?: string; classes?: unknown[] };
    const raw = x?.format === FORMAT && Array.isArray(x.classes) ? x.classes : [x];
    const all = raw.map((c) => readClass(JSON.stringify(c)));
    return all.length && all.every((c): c is ClassRoom => c !== null) ? all : null;
  } catch {
    return null;
  }
}

/** Các lớp gom theo học kỳ. Tên khác nhau về dấu, hoa thường hay khoảng trắng vẫn là một kỳ. */
export function groupByTerm(classes: ClassRoom[]) {
  const groups = new Map<string, { key: string; term: string; classes: ClassRoom[] }>();
  for (const c of classes) {
    const key = plain(c.term);
    if (!groups.has(key)) groups.set(key, { key, term: c.term.trim(), classes: [] });
    groups.get(key)!.classes.push(c);
  }
  return [...groups.values()];
}
