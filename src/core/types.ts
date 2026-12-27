export type Mark = "absent" | "excused" | "late";

export interface Student {
  id: string; // mã sinh viên
  last: string;
  first: string;
  dob: string;
  status: "active" | "withdrawn";
  /** Ngày vào lớp (yyyy-mm-dd). Các buổi trước ngày này không tính chuyên cần. */
  joined?: string;
}

export interface Session {
  id: string;
  date: string; // yyyy-mm-dd
  time: string;
  /** Buổi miễn trừ: vắng, muộn không bị trừ điểm. */
  exempt: boolean;
  /** Đã điểm danh. */
  taken: boolean;
}

export interface Bonus {
  id: string;
  studentId: string;
  sessionId: string | null;
  points: number;
  reason: string;
}

export interface Part {
  id: string;
  name: string;
  weight: number;
}

/** Điểm đã chốt khi xuất: giá trị đã làm tròn và số điểm cộng đã dùng cho cột này. */
export interface Lock {
  at: string;
  values: Record<string, { score: number; used: number }>;
}

export interface Column {
  id: string;
  name: string;
  weight: number; // %
  max: number;
  kind: "attendance" | "manual" | "average";
  parts: Part[];
  /** Cột trung bình: bài chưa có điểm tính là 0 (nếu không thì bỏ qua). */
  missingAsZero: boolean;
  lock?: Lock;
}

export interface Rules {
  base: number;
  absent: number;
  excused: number;
  /** Bao nhiêu lần muộn bằng 1 vắng. 0 = không trừ khi đi muộn. */
  latePerAbsence: number;
  lateRemainder: "ignore" | "prorate";
  /** Cảnh báo khi số buổi vắng (đã gồm quy đổi muộn) đạt mức này. 0 = tắt. */
  warnAt: number;
  /** Thứ tự các cột nhận điểm cộng, và 1 điểm cộng tương đương bao nhiêu điểm của cột. */
  bonusTargets: { columnId: string; rate: number }[];
  decimals: 0 | 1 | 2;
}

export interface ExportRecord {
  at: string;
  columnName: string;
  fileName: string;
  count: number;
}

export interface ClassRoom {
  version: 1;
  id: string;
  name: string;
  code: string;
  term: string;
  createdAt: string;
  students: Student[];
  sessions: Session[];
  marks: Record<string, Record<string, Mark>>; // buổi → sinh viên → ký hiệu
  bonuses: Bonus[];
  columns: Column[];
  grades: Record<string, Record<string, number>>; // cột hoặc bài → sinh viên → điểm
  rules: Rules;
  exports: ExportRecord[];
}

export type Cell = string | number | boolean | null;
export interface Sheet {
  name: string;
  rows: Cell[][];
}
