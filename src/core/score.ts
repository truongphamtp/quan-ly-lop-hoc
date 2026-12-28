import type { ClassRoom, Column, Student } from "./types";
import { round } from "./util";

export interface AttendanceSummary {
  absent: number;
  excused: number;
  late: number;
  /** Các buổi nghỉ được miễn trừ điểm. */
  waived: string[];
  countedAbsent: number;
  countedExcused: number;
  countedLate: number;
  lateAsAbsent: number;
  /** Số buổi bị trừ như vắng: đã bỏ lần được miễn, đã cộng muộn quy đổi. */
  equivalent: number;
  /** Số buổi vắng thực tế kể cả lần được miễn, dùng để cảnh báo. */
  actual: number;
  deduction: number;
  score: number;
}

export function attendance(c: ClassRoom, s: Student): AttendanceSummary {
  const n = { absent: 0, excused: 0, late: 0 };
  const counted = { absent: 0, excused: 0, late: 0 };
  const r = c.rules;
  const waived: string[] = [];
  // Các buổi luôn xếp theo ngày, nên những lần nghỉ sớm nhất được miễn trước.
  for (const ses of c.sessions) {
    if (s.joined && ses.date < s.joined) continue;
    const m = c.marks[ses.id]?.[s.id];
    if (!m) continue;
    n[m]++;
    // Nghỉ có phép mà vốn không bị trừ thì không tiêu mất lượt miễn.
    const costs = (m === "absent" && r.absent > 0) || (m === "excused" && r.excused > 0);
    if (costs && waived.length < r.freeAbsences) waived.push(ses.id);
    else counted[m]++;
  }
  const raw = r.latePerAbsence > 0 ? counted.late / r.latePerAbsence : 0;
  const lateAsAbsent = r.lateRemainder === "ignore" ? Math.floor(raw + 1e-9) : raw;
  const equivalent = counted.absent + lateAsAbsent;
  const deduction = equivalent * r.absent + counted.excused * r.excused;
  return {
    ...n,
    countedAbsent: counted.absent,
    countedExcused: counted.excused,
    countedLate: counted.late,
    lateAsAbsent,
    waived,
    equivalent,
    actual: n.absent + lateAsAbsent,
    deduction,
    score: Math.max(0, r.base - deduction),
  };
}

export interface CellScore {
  /** Điểm gốc, trước điểm cộng. null = chưa có. */
  base: number | null;
  /** Số điểm cộng đã dùng cho cột này và số điểm tăng thêm. */
  used: number;
  gain: number;
  /** Điểm cuối cùng của cột, đã làm tròn. */
  final: number | null;
  locked: boolean;
  /** Cột đã khoá nhưng nếu tính lại thì ra số khác (điểm danh, quy định... đã đổi sau khi xuất). */
  recalculated: number | null;
}

export interface StudentScore {
  student: Student;
  attendance: AttendanceSummary;
  cells: Record<string, CellScore>;
  bonusTotal: number;
  /** Điểm cộng chưa dùng được. */
  bonusLeft: number;
  /** Cột đang chờ điểm gốc nên điểm cộng chưa chuyển tiếp. */
  waitingFor: string | null;
  /** Tổng theo trọng số trên thang 10, chỉ gồm các cột đã có điểm. */
  total: number;
  complete: boolean;
}

export const shareOf = (c: ClassRoom, id: string, s: Student) => c.shares?.[id]?.[s.id] ?? 100;

/** Điểm nhập của một người: điểm riêng nếu có, không thì điểm nhóm nhân với % của người đó khi chấm theo nhóm. */
export function gradeOf(c: ClassRoom, x: { id: string; byGroup?: boolean }, s: Student): number | null {
  const own = c.grades[x.id]?.[s.id];
  if (own !== undefined) return own;
  const team = x.byGroup && s.group ? c.groupGrades?.[x.id]?.[s.group] : undefined;
  if (team === undefined) return null;
  const share = shareOf(c, x.id, s);
  if (share === 100) return team;
  const max = c.columns.find((col) => col.id === x.id || col.parts.some((p) => p.id === x.id))?.max ?? Infinity;
  return round(Math.min(max, (team * share) / 100), 4);
}

export function baseScore(c: ClassRoom, col: Column, s: Student, att: AttendanceSummary): number | null {
  if (col.kind === "attendance") return Math.min(col.max, att.score);
  if (col.kind === "manual") return gradeOf(c, col, s);
  let sum = 0;
  let weight = 0;
  let any = false;
  for (const p of col.parts) {
    const g = gradeOf(c, p, s);
    if (g === null && !col.missingAsZero) continue;
    if (g !== null) any = true;
    sum += (g ?? 0) * p.weight;
    weight += p.weight;
  }
  return any && weight > 0 ? sum / weight : null;
}

export function scoreStudent(c: ClassRoom, s: Student): StudentScore {
  const att = attendance(c, s);
  const { decimals, bonusTargets } = c.rules;
  const cells: Record<string, CellScore> = {};
  for (const col of c.columns) {
    const base = baseScore(c, col, s, att);
    const snap = col.lock?.values[s.id];
    cells[col.id] = {
      base,
      used: snap?.used ?? 0,
      gain: 0,
      final: snap ? snap.score : base === null ? null : round(base, decimals),
      locked: !!snap,
      recalculated: null,
    };
  }

  const bonusTotal = c.bonuses.reduce((t, b) => (b.studentId === s.id ? t + b.points : t), 0);
  // Điểm cộng đã dùng ở cột khoá được trừ trước, để không cộng hai lần.
  let left = Math.max(0, bonusTotal - Object.values(cells).reduce((t, x) => t + x.used, 0));
  let waitingFor: string | null = null;
  for (const { columnId, rate } of bonusTargets) {
    if (left <= 1e-9) break;
    const col = c.columns.find((x) => x.id === columnId);
    const cell = cells[columnId];
    if (!col || cell.locked || rate <= 0) continue;
    if (cell.base === null) {
      waitingFor = col.name; // chờ có điểm gốc, chưa chuyển sang cột sau
      break;
    }
    const used = Math.min(left, Math.max(0, col.max - cell.base) / rate);
    cell.used = used;
    cell.gain = used * rate;
    cell.final = round(cell.base + cell.gain, decimals);
    left -= used;
  }

  let total = 0;
  let complete = true;
  for (const col of c.columns) {
    const cell = cells[col.id];
    if (cell.locked) {
      const rate = bonusTargets.find((t) => t.columnId === col.id)?.rate ?? 0;
      cell.gain = cell.used * rate;
      const again = cell.base === null ? null : round(Math.min(col.max, cell.base + cell.gain), decimals);
      if (again !== cell.final) cell.recalculated = again;
    }
    if (cell.final === null) complete = false;
    else total += (cell.final / col.max) * 10 * (col.weight / 100);
  }
  return {
    student: s,
    attendance: att,
    cells,
    bonusTotal,
    bonusLeft: left <= 1e-9 ? 0 : left,
    waitingFor,
    total,
    complete: complete && c.columns.length > 0,
  };
}

export const scoreClass = (c: ClassRoom, includeWithdrawn = false) =>
  c.students.filter((s) => includeWithdrawn || s.status === "active").map((s) => scoreStudent(c, s));
