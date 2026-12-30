import { termKey, termLabel } from "./term";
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
  freeAbsences: 0,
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

export interface TakeOptions {
  columns: boolean;
  attendance: boolean;
  bonus: boolean;
}

/** Cột hoặc bài đã có điểm. */
const scored = (c: ClassRoom, id: string) => [c.grades, c.groupGrades, c.shares].some((x) => Object.keys(x?.[id] ?? {}).length > 0);

/**
 * Lấy cột điểm và quy định của lớp khác cho lớp đã có dữ liệu. Cột, bài được ghép theo tên nên điểm đã nhập còn nguyên;
 * cột đã có điểm hoặc đã xuất không bị xoá và không đổi cách tính. Trả về tên các cột như vậy.
 */
export function takeConfig(c: ClassRoom, from: ClassRoom, use: TakeOptions): { extra: string[]; fixed: string[] } {
  const src = copyConfig(from);
  const out = { extra: [] as string[], fixed: [] as string[] };
  const used = (x: Column) => !!x.lock || [x.id, ...x.parts.map((p) => p.id)].some((id) => scored(c, id));
  const pull = <T extends { name: string }>(all: T[], name: string): T | undefined => {
    const i = all.findIndex((x) => plain(x.name) === plain(name));
    return i < 0 ? undefined : all.splice(i, 1)[0];
  };
  if (use.columns) {
    const left = [...c.columns];
    const next = src.columns.map((s): Column => {
      const mine = pull(left, s.name);
      if (!mine) return { ...s, id: newId(), parts: s.parts.map((p) => ({ ...p, id: newId() })) };
      mine.weight = s.weight;
      if (mine.lock || (used(mine) && mine.kind !== s.kind)) {
        if (mine.lock || mine.kind !== s.kind) out.fixed.push(mine.name);
        return mine;
      }
      const parts = [...mine.parts];
      const merged = s.parts.map((p) => {
        const old = pull(parts, p.name);
        if (!old) return { ...p, id: newId() };
        old.weight = p.weight;
        if (!scored(c, old.id)) setFlag(old, p.byGroup);
        return old;
      });
      const byGroup = scored(c, mine.id) ? mine.byGroup : s.byGroup;
      Object.assign(mine, { kind: s.kind, max: s.max, missingAsZero: s.missingAsZero, parts: [...merged, ...parts.filter((p) => scored(c, p.id))] });
      setFlag(mine, byGroup);
      return mine;
    });
    const kept = left.filter(used);
    out.extra = kept.map((x) => x.name);
    c.columns = [...next, ...kept];
  }
  if (use.attendance) {
    const { base, absent, excused, freeAbsences, latePerAbsence, lateRemainder, warnAt } = src.rules;
    Object.assign(c.rules, { base, absent, excused, freeAbsences, latePerAbsence, lateRemainder, warnAt });
  }
  if (use.bonus) {
    c.rules.decimals = src.rules.decimals;
    c.rules.bonusTargets = src.rules.bonusTargets.flatMap((t) => {
      const name = plain(src.columns.find((x) => x.id === t.columnId)?.name ?? "");
      const col = c.columns.find((x) => plain(x.name) === name);
      return col ? [{ columnId: col.id, rate: t.rate }] : [];
    });
  }
  cleanTargets(c);
  return out;
}

const setFlag = (x: { byGroup?: boolean }, on: boolean | undefined) => {
  if (on) x.byGroup = true;
  else delete x.byGroup;
};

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
    const key = termKey(c.term);
    if (!groups.has(key)) groups.set(key, { key, term: termLabel(c.term), classes: [] });
    groups.get(key)!.classes.push(c);
  }
  return [...groups.values()];
}

/** Xếp lớp theo thứ tự người dùng đã kéo. Lớp chưa có trong thứ tự (mới tạo) đứng đầu. */
export function sortClasses(classes: ClassRoom[], order: string[]) {
  const at = new Map(order.map((id, i) => [id, i]));
  return classes.map((c, i) => ({ c, i, n: at.get(c.id) ?? -1 })).sort((a, b) => a.n - b.n || a.i - b.i).map((x) => x.c);
}

/** Thứ tự mới sau khi đặt lớp `id` cạnh lớp `target`. Chỉ đổi chỗ trong cùng học kỳ, thứ tự các học kỳ giữ nguyên. */
export function moveClass(sorted: ClassRoom[], id: string, target: string, after: boolean): string[] {
  const ids = sorted.map((c) => c.id);
  const moved = sorted.find((c) => c.id === id);
  const same = sorted.filter((c) => moved && !!c.archived === !!moved.archived && termKey(c.term) === termKey(moved.term)).map((c) => c.id);
  if (id === target || !same.includes(target)) return ids;
  const next = same.filter((x) => x !== id);
  next.splice(next.indexOf(target) + (after ? 1 : 0), 0, id);
  return ids.map((x) => (same.includes(x) ? next.shift()! : x));
}
