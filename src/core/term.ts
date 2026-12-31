/** Học kỳ của lớp. Lưu dạng "HK2 2026-2027" như các bản trước, hiện ra "HKII 2026-2027". */
import { plain } from "./util";

export const SEMESTERS = [["1", "HKI"], ["2", "HKII"], ["Hè", "Hè"]] as const;
export type Semester = "" | (typeof SEMESTERS)[number][0];

export interface Term {
  semester: Semester;
  /** "2026-2027" */
  year: string;
}

const FIRST_MONTH = 8;

/** Năm học của một ngày. Năm học mới tính từ tháng 8. */
export function schoolYear(d = new Date()) {
  const y = d.getMonth() + 1 >= FIRST_MONTH ? d.getFullYear() : d.getFullYear() - 1;
  return `${y}-${y + 1}`;
}

/** Các năm học để chọn: hai năm trước đến một năm sau, thêm năm đang dùng nếu nằm ngoài. */
export function yearChoices(now = new Date(), current = "") {
  const y = Number(schoolYear(now).slice(0, 4));
  const all = [1, 0, -1, -2].map((n) => `${y + n}-${y + n + 1}`);
  return !current || all.includes(current) ? all : [...all, current].sort().reverse();
}

export function parseTerm(term: string): Term {
  const y = term.match(/(\d{4}|\d{2})\s*[-–/]\s*(\d{4}|\d{2})/);
  const full = (s: string) => (s.length === 2 ? `20${s}` : s);
  const p = plain(term);
  const n = p.match(/(?:hk|hoc ky|ky) ?(1|2|ii|i)\b/)?.[1];
  return { semester: /\bhe\b/.test(p) ? "Hè" : !n ? "" : n === "1" || n === "i" ? "1" : "2", year: y ? `${full(y[1])}-${full(y[2])}` : "" };
}

export const formatTerm = (t: Term) => [t.semester && (t.semester === "Hè" ? "Hè" : `HK${t.semester}`), t.year].filter(Boolean).join(" ");

/** Chỉ hiểu trọn vẹn khi có đủ kỳ và năm; tên tự đặt kiểu cũ thì giữ nguyên. */
const known = (term: string) => {
  const t = parseTerm(term);
  return t.semester && t.year ? t : null;
};

export function termLabel(term: string) {
  const t = known(term);
  return t ? `${SEMESTERS.find(([k]) => k === t.semester)![1]} ${t.year}` : term.trim();
}

/** Khoá gom lớp: "HKII 2026-2027" và "Học kỳ 2, 2026-2027" là một. */
export function termKey(term: string) {
  const t = known(term);
  return plain(t ? formatTerm(t) : term);
}

/** Học kỳ điền sẵn cho lớp mới: theo lớp gần nhất nếu cùng năm học hiện tại, không thì đoán theo tháng. */
export function defaultTerm(latest: string, now = new Date()): string {
  const year = schoolYear(now);
  const last = parseTerm(latest);
  const m = now.getMonth() + 1;
  // Học kỳ 2 của trường bắt đầu từ tuần cuối tháng 12 (năm học 2026-2027: 28/12).
  const second = m === 12 && now.getDate() >= 25;
  const semester = last.year === year && last.semester ? last.semester : second ? "2" : m >= FIRST_MONTH ? "1" : m >= 6 ? "Hè" : "2";
  return formatTerm({ semester, year });
}
