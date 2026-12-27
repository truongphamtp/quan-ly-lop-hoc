import type { ClassRoom, Column, Rules } from "./types";
import type { Roster } from "./roster";
import { makeSession, sortSessions } from "./roster";
import { newId } from "./util";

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
  exemptFirst: boolean;
}

export function createClass(n: NewClass): ClassRoom {
  // Bản riêng của lớp: dữ liệu từ giao diện có thể đã bị immer đóng băng.
  const { columns, rules } = JSON.parse(JSON.stringify({ columns: n.columns, rules: n.rules })) as ClassRoom;
  const c: ClassRoom = {
    version: 1,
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
  sortSessions(c);
  if (n.exemptFirst && c.sessions[0]) c.sessions[0].exempt = true;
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

/** Kiểm tra dữ liệu đọc từ file sao lưu trước khi dùng. */
export function isClassRoom(x: unknown): x is ClassRoom {
  const c = x as ClassRoom;
  return (
    !!c &&
    c.version === 1 &&
    typeof c.id === "string" &&
    typeof c.name === "string" &&
    [c.students, c.sessions, c.bonuses, c.columns, c.exports].every(Array.isArray) &&
    [c.marks, c.grades, c.rules].every((o) => !!o && typeof o === "object")
  );
}
