import type { Cell, ClassRoom, Column, Sheet } from "./types";
import { scoreStudent, scoreClass, shareOf } from "./score";
import { codeFromName, findHeader, text } from "./roster";
import { baseName, isoToVn, plain, round } from "./util";

export interface Template {
  fileName: string;
  sheet: Sheet;
  code: string;
  weight: number | null;
  rows: { index: number; id: string; name: string; max: number | null; current: Cell }[];
  gradeCol: number;
}

const num = (c: Cell | undefined) => {
  const t = text(c).replace(",", ".");
  return t && !isNaN(Number(t)) ? Number(t) : null;
};

export function parseTemplate(sheet: Sheet, fileName: string): Template {
  const h = findHeader(sheet.rows);
  if (!h) throw new Error("Không tìm thấy cột “Student ID” trong file.");
  const { col } = h;
  if (col.grade === undefined)
    throw new Error("Không tìm thấy cột “Grade”. Đây có thể là file danh sách, không phải file nhập điểm.");
  const rows: Template["rows"] = [];
  let weight: number | null = null;
  sheet.rows.forEach((r, index) => {
    if (index <= h.row) return;
    const id = text(r[col.id!]);
    if (!/\d/.test(id)) return;
    if (weight === null && col.weight !== undefined) weight = num(r[col.weight]);
    rows.push({
      index,
      id,
      name: [col.last, col.first, col.full].map((i) => (i === undefined ? "" : text(r[i]))).filter(Boolean).join(" "),
      max: col.max === undefined ? null : num(r[col.max]),
      current: r[col.grade!] ?? null,
    });
  });
  if (!rows.length) throw new Error("File không có sinh viên nào.");
  return { fileName, sheet, code: codeFromName(fileName), weight, rows, gradeCol: col.grade };
}

/** Đoán cột điểm từ tên file, ví dụ "CLASS_IB404F-Chuyen_can" → cột "Chuyên cần". */
export function guessColumn(t: Template, columns: Column[]): Column | null {
  const name = baseName(t.fileName);
  const tail = plain(name.slice(name.indexOf("-") + 1));
  return columns.find((c) => plain(c.name) === tail) ?? null;
}

export interface FilledRow {
  index: number;
  id: string;
  name: string;
  score: number | null;
  issue: "unknown" | "withdrawn" | "missing" | "tooHigh" | null;
}
export interface Fill {
  rows: FilledRow[];
  /** Sinh viên đang học nhưng không có trong file mẫu. */
  notInFile: string[];
  overwritten: number;
  warnings: string[];
  /** Có lỗi khiến file chắc chắn sai, không cho xuất. */
  blocked: boolean;
}

export function fillTemplate(c: ClassRoom, t: Template, col: Column): Fill {
  const byId = new Map(c.students.map((s) => [s.id, s]));
  const seen = new Set<string>();
  let duplicate = false;
  let overwritten = 0;
  const rows = t.rows.map((r): FilledRow => {
    if (seen.has(r.id)) duplicate = true;
    seen.add(r.id);
    const s = byId.get(r.id);
    const base = { index: r.index, id: r.id, name: r.name };
    if (!s) return { ...base, score: null, issue: "unknown" };
    const score = scoreStudent(c, s).cells[col.id].final;
    if (score === null) return { ...base, score, issue: "missing" };
    if (r.current !== null && num(r.current) !== score) overwritten++;
    const issue = score > (r.max ?? col.max) ? "tooHigh" : s.status === "withdrawn" ? "withdrawn" : null;
    return { ...base, score, issue };
  });
  const count = (i: FilledRow["issue"]) => rows.filter((r) => r.issue === i).length;
  const notInFile = c.students.filter((s) => s.status === "active" && !seen.has(s.id)).map((s) => `${s.last} ${s.first} (${s.id})`);
  const w: string[] = [];
  if (t.code && c.code && plain(t.code) !== plain(c.code)) w.push(`File của lớp ${t.code}, còn lớp đang mở là ${c.code}.`);
  if (count("unknown")) w.push(`${count("unknown")} sinh viên có trong file nhưng không có trong lớp: ô điểm để trống.`);
  if (notInFile.length) w.push(`${notInFile.length} sinh viên đang học không có trong file: ${notInFile.slice(0, 5).join(", ")}${notInFile.length > 5 ? "…" : ""}`);
  if (count("missing")) w.push(`${count("missing")} sinh viên chưa có điểm: ô điểm để trống.`);
  if (count("withdrawn")) w.push(`${count("withdrawn")} sinh viên đã huỷ lớp vẫn có trong file.`);
  if (count("tooHigh")) w.push(`${count("tooHigh")} điểm vượt mức tối đa của file.`);
  const untaken = c.sessions.filter((x) => !x.taken).length;
  if (col.kind === "attendance" && !col.lock && untaken) w.push(`${untaken} buổi chưa điểm danh, đang tính như cả lớp có mặt.`);
  if (duplicate) w.push("Có mã sinh viên bị lặp trong file.");
  if (overwritten) w.push(`${overwritten} ô đã có điểm khác trong file sẽ bị thay bằng điểm mới.`);
  if (t.weight !== null && Math.abs(t.weight - col.weight) > 0.001)
    w.push(`Trọng số trong file là ${t.weight}%, còn cột “${col.name}” đang đặt ${col.weight}%.`);
  return { rows, notInFile, overwritten, warnings: w, blocked: count("tooHigh") > 0 || rows.every((r) => r.score === null) };
}

/** Bản sao của file mẫu, chỉ thay cột Grade. */
export function buildSheet(t: Template, fill: Fill, asText: boolean, decimals: number): Sheet {
  const scores = new Map(fill.rows.map((r) => [r.index, r.score]));
  return {
    name: t.sheet.name,
    rows: t.sheet.rows.map((r, i) => {
      const score = scores.get(i);
      if (score == null) return r;
      const copy = r.slice();
      while (copy.length <= t.gradeCol) copy.push(null);
      copy[t.gradeCol] = asText ? score.toFixed(decimals) : score;
      return copy;
    }),
  };
}

export const outputName = (t: Template) => `${baseName(t.fileName)}.xlsx`;

/** Chốt điểm sau khi xuất. Giữ điểm đã chốt trước đó của người không có trong lần xuất này. */
export function recordExport(c: ClassRoom, columnId: string, fill: Fill, fileName: string) {
  const col = c.columns.find((x) => x.id === columnId)!;
  const values = { ...col.lock?.values };
  const byId = new Map(c.students.map((s) => [s.id, s]));
  let count = 0;
  for (const r of fill.rows) {
    if (r.score === null) continue;
    count++;
    const s = byId.get(r.id)!;
    values[r.id] = { score: r.score, used: scoreStudent(c, s).cells[columnId].used };
  }
  const at = new Date().toISOString();
  col.lock = { at, values };
  c.exports.unshift({ at, columnName: col.name, fileName, count });
}

/** Lớp không dùng điểm cộng thì các bảng xuất ra không có cột này. */
const ifBonus = <T>(c: ClassRoom, x: T): T[] => (c.bonuses.length ? [x] : []);

/** Bảng điểm tổng hợp để giảng viên tự lưu, không phải file của hệ thống. */
export function gradebookSheet(c: ClassRoom): Sheet {
  const head = ["STT", "Mã sinh viên", "Họ lót", "Tên", "Ngày sinh", "Vắng", "Có phép", "Muộn", ...ifBonus(c, "Điểm cộng")];
  return {
    name: "Bảng điểm",
    rows: [
      [...head, ...c.columns.flatMap((x) => [...(x.byGroup ? [`${x.name}: % điểm nhóm`] : []), `${x.name} (${x.weight}%)`]), "Tổng tạm tính"],
      ...scoreClass(c).map((s, i): Cell[] => [
        i + 1, s.student.id, s.student.last, s.student.first, s.student.dob,
        s.attendance.absent, s.attendance.excused, s.attendance.late, ...ifBonus(c, s.bonusTotal),
        ...c.columns.flatMap((x) => [
          ...(x.byGroup ? [s.student.group && c.grades[x.id]?.[s.student.id] === undefined ? shareOf(c, x.id, s.student) : null] : []),
          s.cells[x.id].final,
        ]),
        round(s.total, 2),
      ]),
    ],
  };
}

/** Bảng điểm danh gửi sinh viên theo dõi. Chỉ gồm các buổi đã điểm danh, không có ngày sinh. */
export function attendanceSheet(c: ClassRoom): Sheet {
  const taken = c.sessions.map((s, i) => ({ s, i })).filter((x) => x.s.taken);
  const code = { absent: "V", excused: "P", late: "M" };
  const rows: Cell[][] = [
    ["STT", "Mã sinh viên", "Họ lót", "Tên", ...taken.map(({ s, i }) => `Buổi ${i + 1}\n${isoToVn(s.date)}`), "Vắng", "Có phép", "Muộn", ...ifBonus(c, "Điểm cộng"), "Điểm chuyên cần"],
    ...scoreClass(c).map(({ student: s, attendance: a, bonusTotal }, n): Cell[] => [
      n + 1, s.id, s.last, s.first,
      ...taken.map(({ s: ses }) => {
        if (s.joined && ses.date < s.joined) return "-";
        const m = c.marks[ses.id]?.[s.id];
        return m ? code[m] + (a.waived.includes(ses.id) ? "*" : "") : null;
      }),
      a.absent, a.excused, a.late, ...ifBonus(c, bonusTotal), round(a.score, 2),
    ]),
    [],
    [null, "Ghi chú: V = vắng, P = có phép, M = muộn, ô trống = có mặt, * = lần nghỉ được miễn trừ điểm, - = chưa vào lớp."],
  ];
  return { name: "Điểm danh", rows };
}
