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

export interface CodeParts {
  code: string;
  number: string;
  section: string;
}

/** Ngược với splitCode. Tên lớp bắt đầu bằng số thì chèn khoảng trắng để không lẫn vào số hiệu. */
export const joinCode = (p: CodeParts) => `${p.code.trim()}${p.number}${p.number && /^\d/.test(p.section.trim()) ? " " : ""}${p.section.trim()}`;

/** Nhận "IB404F" lẫn "IB 404". */
export function findSubject(code: string): Subject | undefined {
  const x = splitCode(code);
  return x ? all.get(`${x.code} ${x.number}`) : undefined;
}

/**
 * Loại hình của lớp theo mã môn, số hiệu và tên lớp. Môn có nhiều loại hình thì theo cách đặt tên lớp của trường:
 * lớp chỉ có chữ là LEC (ACC403B), có số ở cuối là phần còn lại (ACC403B1 là LAB). Không chắc thì để trống.
 */
export function kindOf(code: string) {
  const kinds = Object.keys(findSubject(code)?.credits ?? {});
  if (kinds.length < 2) return kinds[0] ?? "";
  const section = splitCode(code)!.section;
  if (!section || !kinds.includes("LEC")) return "";
  if (!/\d$/.test(section)) return "LEC";
  const rest = kinds.filter((k) => k !== "LEC");
  return rest.length === 1 ? rest[0] : "";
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
