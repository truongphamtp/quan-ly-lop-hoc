/** Danh mục môn học lấy từ thời khoá biểu của trường: mã môn, tên, số tín chỉ theo từng loại hình. */
import data from "./subjects.json";

export interface Subject {
  code: string;
  name: string;
  /** Loại hình → số tín chỉ của phần đó. Một môn có thể là 2 tín chỉ LEC và 1 tín chỉ LAB. */
  credits: Record<string, number>;
}

const all = new Map((data as unknown as [string, string, Record<string, number>][]).map(([code, name, credits]) => [code, { code, name, credits }]));

/** "IB404F" → mã môn "IB", số hiệu "404", lớp "F". Nhận cả mã có gạch nối như "CMU-CS252A". */
export function splitCode(code: string) {
  const m = code.trim().match(/^([A-Za-z]+(?:-[A-Za-z]+)*)[\s-]*(\d+)\s*(.*)$/);
  return m ? { code: m[1].toUpperCase(), number: m[2], section: m[3].trim() } : null;
}

/** Nhận "IB404F" lẫn "IB 404". */
export function findSubject(code: string): Subject | undefined {
  const x = splitCode(code);
  return x ? all.get(`${x.code} ${x.number}`) : undefined;
}

/** Loại hình của môn, khi môn chỉ có một loại. */
export function onlyKind(s: Subject | undefined) {
  const kinds = Object.keys(s?.credits ?? {});
  return kinds.length === 1 ? kinds[0] : "";
}

/** Số tín chỉ của môn. Chưa biết loại hình thì chỉ trả lời khi mọi loại hình đều như nhau. */
export function creditsOf(code: string, kind = ""): number | undefined {
  const s = findSubject(code);
  if (!s) return undefined;
  if (s.credits[kind]) return s.credits[kind];
  const values = [...new Set(Object.values(s.credits))];
  return values.length === 1 ? values[0] : undefined;
}

/** Giờ quy định: 15 giờ một tín chỉ. Tranh tài giải pháp (số hiệu 396, 496) là 1 tín chỉ nhưng tính 45 giờ. */
export const plannedHours = (number: string, credits: number) => (credits === 1 && /^[34]96$/.test(number) ? 45 : credits * 15);
