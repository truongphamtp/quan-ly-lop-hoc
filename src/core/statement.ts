/** Phiếu kê khối lượng của một học kỳ: mẫu KL 05 (giảng dạy, hướng dẫn) và KL 06 (chấm bài). */
import { cellRef, defaultHeader, hoursOf, type PageCells } from "./logbook";
import { text } from "./roster";
import type { ClassRoom, Sheet } from "./types";
import { plain } from "./util";

/** Loại hình đúng theo ba phần của mẫu KL 05. */
export const KINDS = [
  { name: "Lý thuyết", codes: ["LEC", "DIS", "WOR", "DEM"] },
  { name: "Thực hành", codes: ["LAB", "STD", "CON", "FLD"] },
  { name: "Đồ án, thực tập", codes: ["CLC", "INT", "PRJ"] },
];
const PROJECT = 2;
export const groupOf = (kind: string | undefined) => KINDS.findIndex((g) => g.codes.includes(kind ?? ""));

export interface Teacher {
  lecturer: string;
  gvCode: string;
  degree: string;
  position: string;
  phone: string;
  contract: string;
  school: string;
  faculty: string;
}

/** Chỗ sửa tay của một dòng. Không có thì dùng số ứng dụng tính ra. */
export interface RowEdit {
  off?: boolean;
  qty?: number;
  planned?: number;
  actual?: number;
  date?: string;
}
export interface TermInfo {
  semester: string;
  year: string;
  rows: Record<string, RowEdit>;
}

/** "HK2 2026-2027" → kỳ "2", năm "2026-2027". */
export function guessTerm(term: string): TermInfo {
  const y = term.match(/(\d{4}|\d{2})\s*[-–/]\s*(\d{4}|\d{2})/);
  const full = (s: string) => (s.length === 2 ? `20${s}` : s);
  const p = plain(term);
  const n = p.match(/(?:hk|hoc ky|ky)\s*(\d|i{1,3}\b)/)?.[1];
  return { semester: /\bhe\b/.test(p) ? "Hè" : (n ?? "").toUpperCase(), year: y ? `${full(y[1])}-${full(y[2])}` : "", rows: {} };
}

/**
 * Số sinh viên phần mình. Lớp hai người dạy thì chia đôi; người thừa ra được giao cho một trong hai theo mã lớp,
 * ngẫu nhiên nhưng cố định, nên hai máy không cùng nhận hoặc cùng bỏ người đó.
 */
export function myShare(c: ClassRoom, count: number, two: boolean, owner: boolean) {
  if (!two) return count;
  const coin = [...c.id].reduce((h, x) => (h * 31 + x.charCodeAt(0)) >>> 0, 7) % 2 === 0;
  return Math.floor(count / 2) + (count % 2 && coin === owner ? 1 : 0);
}

export const GRADING = { test: "Kiểm tra thường kỳ", solo: "Thu hoạch cá nhân", team: "Thu hoạch nhóm" };
export type Grading = keyof typeof GRADING;

export function gradingOf(name: string): Grading | null {
  const p = plain(name);
  if (p.includes("thu hoach")) return p.includes("nhom") ? "team" : "solo";
  return p.includes("thuong ky") || (p.includes("kiem tra") && !/giua|cuoi|ket thuc/.test(p)) ? "test" : null;
}

/** Số bài mỗi sinh viên phải chấm theo từng loại, dựa vào tên cột điểm và tên từng bài. */
export function gradingCounts(c: ClassRoom): Partial<Record<Grading, number>> {
  const out: Partial<Record<Grading, number>> = {};
  const add = (g: Grading | null, n = 1) => void (g && (out[g] = (out[g] ?? 0) + n));
  for (const col of c.columns) {
    if (col.kind === "attendance") continue;
    const parts = col.kind === "average" ? col.parts.map((p) => gradingOf(p.name)) : [];
    if (parts.some(Boolean)) parts.forEach((g) => add(g));
    else add(gradingOf(col.name), Math.max(1, parts.length));
  }
  return out;
}

export interface Row {
  key: string;
  /** Phần của phiếu: 0..2 trong KL 05, 0..1 trong KL 06. */
  part: number;
  classIds: string[];
  code: string;
  number: string;
  classes: string;
  subject: string;
  /** Loại hình (KL 05) hoặc nội dung chấm (KL 06). */
  what: string;
  /** null = phải nhập tay. */
  qty: number | null;
  planned: number;
  actual: number;
  date: string;
  off: boolean;
  two: boolean;
}

export interface Membership {
  two: boolean;
  owner: boolean;
}

export function buildRows(classes: ClassRoom[], edits: TermInfo["rows"], member: (c: ClassRoom) => Membership) {
  const teaching: Row[] = [];
  const grading: Row[] = [];
  const sum = (c: ClassRoom, taken: boolean) => c.sessions.reduce((t, s) => (taken && !s.taken ? t : t + hoursOf(s).length), 0);
  const groups = new Map<string, { row: Row; c: ClassRoom }[]>();
  for (const c of classes) {
    const h = defaultHeader(c, "");
    const [code = "", number = ""] = h.subjectCode.trim().split(/\s+/);
    const m = member(c);
    const e = edits[`t:${c.id}`] ?? {};
    const row: Row = {
      key: `t:${c.id}`, part: groupOf(c.kind), classIds: [c.id], code, number, classes: h.classCode, subject: h.subject || c.name, what: c.kind ?? "",
      qty: e.qty ?? myShare(c, c.students.filter((s) => s.status === "active").length, m.two, m.owner),
      planned: e.planned ?? sum(c, false), actual: e.actual ?? sum(c, true), date: "", off: !!e.off, two: m.two,
    };
    teaching.push(row);
    const id = plain(`${code} ${number}`) || c.id;
    groups.set(id, [...(groups.get(id) ?? []), { row, c }]);
  }
  const order = (a: Row, b: Row) => a.part - b.part || `${a.code} ${a.number} ${a.classes}`.localeCompare(`${b.code} ${b.number} ${b.classes}`, "vi", { numeric: true });
  teaching.sort(order);

  for (const [id, all] of groups) {
    all.sort((a, b) => order(a.row, b.row));
    const make = (key: string, part: number, what: string, use: typeof all, qty: number | null, off: boolean) => {
      const e = edits[key] ?? {};
      const f = use[0].row;
      grading.push({
        key, part, what, classIds: use.map((x) => x.c.id), code: f.code, number: f.number, subject: f.subject,
        classes: use.map((x) => x.row.classes).filter(Boolean).join(","),
        qty: e.qty ?? qty, planned: 0, actual: 0, date: e.date ?? "", off: e.off ?? off, two: use.some((x) => x.row.two),
      });
    };
    const total = (use: typeof all, times: (c: ClassRoom) => number) => use.reduce((t, x) => t + (x.row.qty ?? 0) * times(x.c), 0);
    for (const g of Object.keys(GRADING) as Grading[]) {
      const use = all.filter((x) => gradingCounts(x.c)[g]);
      // Bài nhóm tính theo số nhóm, ứng dụng không biết có bao nhiêu nhóm.
      if (use.length) make(`g:${id}:${g}`, 0, GRADING[g], use, g === "team" ? null : total(use, (c) => gradingCounts(c)[g]!), false);
    }
    make(`f:${id}`, 1, "Kết thúc học phần", all, total(all, () => 1), all.every((x) => x.row.part === PROJECT));
  }
  grading.sort(order);
  return { teaching, grading };
}

type Label = keyof Teacher;
const LABELS: [Label, RegExp][] = [
  ["school", /^truong$/], ["faculty", /^don vi khoa$/], ["gvCode", /^ma gv mydtu$/], ["degree", /^hoc ham hoc vi$/],
  ["lecturer", /^ho ten$/], ["phone", /^dien thoai$/], ["position", /^chuc vu$/], ["contract", /^gv co huu thinh giang$/],
];
type Field = "code" | "number" | "classes" | "subject" | "what" | "qty" | "planned" | "actual" | "date";
const HEADS: [Field, RegExp][] = [
  ["number", /^so hieu$/], ["classes", /^khoi lop$/], ["subject", /^ten hoc phan$/], ["what", /^(loai hinh|noi dung cham)$/],
  ["qty", /^(slsv( buoi)?|so luong)$/], ["planned", /^gio quy dinh$/], ["actual", /^gio thuc te$/], ["date", /^ngay thi$/],
];
interface Section {
  rows: number[];
  cols: Partial<Record<Field, number>>;
  sumRow: number;
}
export interface FormLayout {
  sheet: string;
  info: Partial<Record<Label, string>>;
  /** Giá trị đang có trong file, dùng để lấy thông tin từ phiếu cũ. */
  found: Partial<Teacher>;
  term: { ref: string; text: string } | null;
  sections: Section[];
}

/** Tìm vị trí các ô theo chữ trong mẫu, để dùng được cả khi trường chỉnh lại mẫu. */
function readForm(s: Sheet, parts: number, columns: Field[]): FormLayout {
  const at = (r: number, c: number) => plain(text(s.rows[r]?.[c]));
  const f: FormLayout = { sheet: s.name, info: {}, found: {}, term: null, sections: [] };
  s.rows.forEach((row, r) => {
    row.forEach((cell, c) => {
      const p = plain(text(cell));
      if (!p) return;
      const label = !f.sections.length && LABELS.find(([k, re]) => re.test(p) && !f.info[k]);
      if (label) {
        // Ô giá trị là ô có chữ đầu tiên bên phải; mẫu trống thì theo vị trí của mẫu trường.
        let v = c + 1;
        while (v < row.length && !at(r, v)) v++;
        const value = v < row.length && !LABELS.some(([, re]) => re.test(at(r, v))) && !/^(mau|so|doc lap|cong hoa)\b/.test(at(r, v)) ? v : -1;
        const right = parts === 3 ? 11 : 8;
        const col = value >= 0 ? value : label[0] === "school" || label[0] === "faculty" ? 2 : c > 3 ? right : 3;
        f.info[label[0]] = cellRef(r, col);
        if (value >= 0) f.found[label[0]] = text(row[value]);
      }
      if (!f.term && /^hoc ky .*nam hoc/.test(p)) f.term = { ref: cellRef(r, c), text: text(cell) };
    });
    if (!/^ma hoc phan$/.test(at(r, 0))) return;
    const end = s.rows.findIndex((x, i) => i > r + 1 && x.some((y) => /^tong$/.test(plain(text(y)))));
    if (end < 0) return;
    const cols: Section["cols"] = { code: 0 };
    // Lấy cột đầu tiên khớp tên: các cột trùng tên bên phải là phần dành cho Ban Đào tạo.
    for (const [k, re] of HEADS) {
      const c = [r, r + 1].flatMap((y) => row.map((_, x) => x).filter((x) => re.test(at(y, x)))).sort((a, b) => a - b)[0];
      if (c !== undefined) cols[k] = c;
    }
    f.sections.push({ rows: Array.from({ length: end - r - 2 }, (_, i) => r + 2 + i), cols, sumRow: end });
  });
  const broken = f.sections.length !== parts || f.sections.some((x) => !x.rows.length || columns.some((k) => x.cols[k] === undefined));
  if (broken || !f.term) throw new Error(`Trang tính “${s.name}” không đúng dạng phiếu kê khối lượng của trường.`);
  return f;
}

export interface FormLayouts {
  teaching: FormLayout;
  grading: FormLayout;
}
export function readForms(sheets: Sheet[]): FormLayouts {
  const find = (re: RegExp) => sheets.find((s) => s.rows.slice(0, 12).some((r) => r.some((c) => re.test(plain(text(c))))));
  const teaching = find(/^bang ke khoi luong giang day/);
  const grading = find(/^bang ke khoi luong cham bai/);
  if (!teaching || !grading) throw new Error("File không có đủ hai phiếu: khối lượng giảng dạy (KL 05) và khối lượng chấm bài (KL 06).");
  const base: Field[] = ["number", "classes", "subject", "what", "qty"];
  return { teaching: readForm(teaching, 3, [...base, "planned", "actual"]), grading: readForm(grading, 2, [...base, "date"]) };
}

/** Số thì ghi thành số để Excel cộng được; mã có số 0 ở đầu (như số điện thoại) giữ là chữ. */
const cell = (s: string) => (/^[1-9]\d{0,14}$/.test(s) ? Number(s) : s);
/** Ngày kiểu Excel: số ngày tính từ 30/12/1899. macOS 11 đời đầu không có ô chọn ngày nên người dùng gõ 21/7/2026. */
const day = (s: string, like: string): PageCells[string] => {
  const vn = s.trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  const [y, m, d] = vn ? [vn[3], vn[2], vn[1]].map(Number) : s.split("-").map(Number);
  const number = Math.round(Date.UTC(y, m - 1, d) / 86_400_000) + 25_569;
  return Number.isFinite(number) ? { number, like } : s;
};

export function fillForm(f: FormLayout, rows: Row[], t: Teacher, term: TermInfo, sums: Field[]): PageCells[] {
  const used = rows.filter((r) => !r.off && r.part >= 0);
  const pages: PageCells[] = [];
  const bySection = f.sections.map((_, i) => used.filter((r) => r.part === i));
  const count = Math.max(1, ...f.sections.map((s, i) => Math.ceil(bySection[i].length / s.rows.length)));
  for (let p = 0; p < count; p++) {
    const page: PageCells = { [f.term!.ref]: `(Học kỳ ${term.semester}, Năm học ${term.year})` };
    for (const [k, ref] of Object.entries(f.info) as [Label, string][]) page[ref] = cell(t[k].trim());
    f.sections.forEach((s, i) => {
      const mine = bySection[i].slice(p * s.rows.length, (p + 1) * s.rows.length);
      s.rows.forEach((r, j) => {
        const x = mine[j];
        for (const [k, c] of Object.entries(s.cols) as [Field, number][]) {
          const ref = cellRef(r, c);
          if (!x) page[ref] = "";
          else if (k === "date") page[ref] = x.date ? day(x.date, cellRef(s.rows[0], c)) : "";
          else page[ref] = typeof x[k] === "number" ? (x[k] as number) : cell(String(x[k] ?? ""));
        }
      });
      for (const k of sums) {
        const total = mine.reduce((n, x) => n + Number(x[k] ?? 0), 0);
        page[cellRef(s.sumRow, s.cols[k]!)] = total || "";
      }
    });
    pages.push(page);
  }
  return pages;
}
