import type { Cell, ClassRoom, Session, Sheet } from "./types";
import { text } from "./roster";
import { creditsOf, kindOf, findSubject, plannedHours, splitCode } from "./subjects";
import { plain } from "./util";

export const CAMPUSES = ["HKN", "NVL", "PT", "PVT", "QT", "Online"];
/** Các địa điểm để chọn, thêm nơi đang ghi nếu không nằm trong danh sách (bệnh viện, dã ngoại…). */
export const campusChoices = (now = "") => (now && !CAMPUSES.includes(now) ? [...CAMPUSES, now] : CAMPUSES);
/** Ô nội dung trong mẫu cao hai dòng, mỗi dòng khoảng 40 ký tự. */
export const CONTENT_FITS = 78;
export const HOURS = [1, 2, 3, 4, 5];
export type DayPart = "morning" | "afternoon" | "evening";
export const DAY_PARTS: Record<DayPart, string> = { morning: "Sáng", afternoon: "Chiều", evening: "Tối" };

/** Thông tin ở đầu trang. */
export interface LogHeader {
  lecturer: string;
  subject: string;
  subjectCode: string;
  classCode: string;
}

/** "IB404F" → mã môn "IB 404", lớp "F". Dùng làm giá trị gợi ý, người dùng sửa được. */
export function defaultHeader(c: ClassRoom, lecturer: string): LogHeader {
  const m = splitCode(c.code);
  const h = {
    lecturer,
    subject: c.name !== c.code ? c.name : "",
    subjectCode: m ? `${m.code} ${m.number}` : "",
    classCode: m ? m.section : "",
    ...c.logbook,
  };
  // Chưa đặt tên môn thì lấy theo danh mục của trường.
  return h.subject.trim() ? h : { ...h, subject: findSubject(h.subjectCode)?.name ?? "" };
}

/** Loại hình người dùng đã chọn, chưa chọn thì theo mã lớp. */
export const classKind = (c: ClassRoom) => c.kind ?? kindOf(c.code);

/** Số tín chỉ và giờ quy định của lớp. undefined khi môn không có trong danh mục và chưa nhập tay. */
export function creditInfo(c: ClassRoom) {
  const { subjectCode } = defaultHeader(c, "");
  const credits = c.credits ?? creditsOf(subjectCode, classKind(c));
  return { credits, hours: credits === undefined ? undefined : plannedHours(splitCode(subjectCode)?.number ?? "", credits) };
}

/** 2..7, chủ nhật là "CN". */
export function weekday(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  const n = new Date(y, m - 1, d).getDay();
  return n === 0 ? "CN" : String(n + 1);
}

function minutes(time: string): [number, number] | null {
  const m = time.match(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/);
  return m ? [Number(m[1]) * 60 + Number(m[2]), Number(m[3]) * 60 + Number(m[4])] : null;
}

export function dayPart(s: Session): DayPart | null {
  const t = minutes(s.time);
  return t && (t[0] < 12 * 60 ? "morning" : t[0] < 17 * 60 + 30 ? "afternoon" : "evening");
}

/** Giờ thứ mấy trong buổi, suy từ giờ học: 13:00-15:00 → 1, 2; 15:15-17:15 → 3, 4. */
export function defaultHours(s: Session): number[] {
  const t = minutes(s.time);
  const part = dayPart(s);
  if (!t || !part || t[1] <= t[0]) return [];
  const start = { morning: 7 * 60, afternoon: 13 * 60, evening: 17 * 60 + 30 }[part];
  const first = Math.max(0, Math.floor((t[0] - start) / 60)) + 1;
  const count = Math.max(1, Math.round((t[1] - t[0]) / 60 - 0.1));
  return HOURS.filter((h) => h >= first && h < first + count);
}
export const hoursOf = (s: Session) => s.hours ?? defaultHours(s);

/** Số sinh viên có mặt (đi muộn vẫn là có mặt). null khi buổi chưa điểm danh. */
export function presentCount(c: ClassRoom, s: Session): number | null {
  if (!s.taken) return null;
  return c.students.filter((x) => {
    if (x.joined && s.date < x.joined) return false;
    // Người huỷ lớp sau buổi này vẫn được tính, để số trong sổ đã ký không đổi.
    if (x.status === "withdrawn" && !(x.withdrawn && s.date < x.withdrawn)) return false;
    const m = c.marks[s.id]?.[x.id];
    return m !== "absent" && m !== "excused";
  }).length;
}

type Field = "day" | "date" | "part" | "hour" | "total" | "room" | "campus" | "present" | "content" | "note";
const HEADS: Record<Exclude<Field, "part">, string> = {
  day: "thu",
  date: "ngay thang nam",
  hour: "thu tu gio",
  total: "tong so gio giang",
  room: "phong hoc",
  campus: "co so",
  present: "so sv co mat",
  content: "noi dung bai giang",
  note: "ghi chu",
};

export interface Layout {
  sheetName: string;
  /** Vị trí hàng dữ liệu (tính từ 0). */
  rows: number[];
  cols: Partial<Record<Field, number>>;
  /** Cột ghi chữ Sáng, Chiều, Tối. */
  partLabel: number;
  /** Ô ghi tổng số giờ dạy của trang, ở dòng “Tổng (Total)”. */
  sum: string | null;
  grid: Cell[][];
  head: { lecturer: string; subject: string; subjectCode: string; classCode: string; page: string };
  classPrefix: string;
  pagePrefix: string;
  problems: string[];
}

export function cellRef(r: number, c: number) {
  let s = "";
  for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return `${s}${r + 1}`;
}

/** Ô vuông có dấu X (mã 253) trong font Wingdings; ô trống của mẫu là "o". */
const CROSS = "\u00fd";
// Font Wingdings: ①..⑤ nền trắng, và ❶..❺ nền đen cho giờ được chọn.
const CIRCLES = "\u0081\u0082\u0083\u0084\u0085";
const FILLED = "\u008c\u008d\u008e\u008f\u0090";

/** Tìm vị trí các ô cần điền dựa vào chữ trong mẫu, để dùng được cả khi trường dời hàng, cột. */
export function readLayout(sheet: Sheet): Layout {
  const { rows: grid } = sheet;
  const at = (r: number, c: number) => plain(text(grid[r]?.[c]));
  const headRow = grid.findIndex((r) => r.some((x) => plain(text(x)) === HEADS.day) && r.some((x) => plain(text(x)) === HEADS.date));
  if (headRow < 0) throw new Error("Không tìm thấy bảng có cột “Thứ” và “Ngày tháng năm” trong mẫu.");
  const problems: string[] = [];
  const cols: Layout["cols"] = {};
  const colOf = (name: string) => grid[headRow].findIndex((_, c) => at(headRow, c) === name);
  for (const k of Object.keys(HEADS) as (keyof typeof HEADS)[]) {
    const c = colOf(HEADS[k]);
    if (c >= 0) cols[k] = c;
    else problems.push(`Mẫu không có cột “${{ day: "Thứ", date: "Ngày tháng năm", hour: "Thứ tự giờ", total: "Tổng số giờ giảng", room: "Phòng học", campus: "Cơ sở", present: "Số sv có mặt", content: "Nội dung bài giảng", note: "Ghi chú" }[k]}”, thông tin này sẽ không được điền.`);
  }
  const rows: number[] = [];
  for (let r = headRow + 1; r < grid.length; r++) if (/^[….\s]+\/[….\s]+\/[….\s]+$/.test(text(grid[r][cols.date!]))) rows.push(r);
  if (!rows.length) throw new Error("Không tìm thấy các hàng trống (…./…./….) để điền buổi học trong mẫu.");

  const boxes = grid[rows[0]].findIndex((x) => text(x) === "ooo");
  if (boxes >= 0) cols.part = boxes;
  else problems.push("Không nhận ra ba ô vuông Sáng, Chiều, Tối trong mẫu, cần đánh dấu tay.");
  const partLabel = grid[rows[0]].findIndex((x) => /^sang .*chieu .*toi/.test(plain(text(x))));
  if (cols.hour !== undefined && !HOURS.every((h) => String(grid[rows[0]][cols.hour!] ?? "").includes(CIRCLES[h - 1]))) {
    delete cols.hour;
    problems.push("Không nhận ra các số giờ khoanh tròn trong mẫu, cần đánh dấu tay.");
  }

  const last = rows[rows.length - 1];
  const sumRow = grid.findIndex((r, i) => i > last && r.some((x) => /^tong( total)?$/.test(plain(text(x)))));
  const sum = sumRow >= 0 && cols.total !== undefined ? cellRef(sumRow, cols.total) : null;
  if (!sum) problems.push("Không tìm thấy dòng “Tổng (Total)” trong mẫu, tổng số giờ sẽ không được điền.");

  const isLabel = (r: number, c: number) => /^\(|:/.test(text(grid[r][c]));
  const locate = (test: (s: string) => boolean) => {
    for (let r = 0; r < headRow; r++) for (let c = 0; c < grid[r].length; c++) if (test(at(r, c))) return [r, c];
    return null;
  };
  /** Ô giá trị bên phải nhãn: ô có chữ mẫu, hoặc ô sát trước nhãn kế tiếp nếu mẫu để trống. */
  const valueOf = (label: string, name: string) => {
    const p = locate((s) => s.startsWith(label));
    if (!p) throw new Error(`Không tìm thấy mục “${name}” trong mẫu.`);
    const [r, c0] = p;
    for (let c = c0 + 1; c < grid[r].length; c++) {
      if (!text(grid[r][c])) continue;
      return cellRef(r, isLabel(r, c) ? Math.max(c0 + 1, c - 1) : c);
    }
    return cellRef(r, c0 + 1);
  };
  const inline = (label: string, name: string): [string, string] => {
    const p = locate((s) => s === label || s.startsWith(`${label} `));
    if (!p) throw new Error(`Không tìm thấy mục “${name}” trong mẫu.`);
    return [cellRef(p[0], p[1]), text(grid[p[0]][p[1]]).replace(/:.*$/s, ": ")];
  };
  const [classRef, classPrefix] = inline("lop", "Lớp");
  const [pageRef, pagePrefix] = inline("trang so", "Trang số");
  return {
    sheetName: sheet.name,
    rows,
    cols,
    partLabel,
    sum,
    grid,
    head: {
      subject: valueOf("ten mon hoc", "Tên môn học"),
      lecturer: valueOf("ho ten giang vien", "Họ tên giảng viên"),
      subjectCode: valueOf("ma mon hoc", "Mã môn học"),
      classCode: classRef,
      page: pageRef,
    },
    classPrefix,
    pagePrefix,
    problems,
  };
}

/** Chữ, số, số theo cách hiển thị của ô khác (như ngày), hoặc chữ có font và cỡ riêng (không đổi định dạng của ô). */
export type CellText = string | number | { number: number; like: string } | { text: string; font: string; size: number };
export type PageCells = Record<string, CellText>;

/** Ba ô vuông, mỗi ô một dòng. Cỡ 9 để đủ ba dòng trong chiều cao hàng của mẫu và thẳng với chữ bên cạnh. */
const boxes3 = (part: DayPart | null): CellText => ({
  text: (Object.keys(DAY_PARTS) as DayPart[]).map((k) => (k === part ? CROSS : "o")).join("\n"),
  font: "Wingdings",
  size: 9,
});

/** Nội dung từng trang. Ô không có dữ liệu thì không ghi, nên giữ nguyên dấu chấm của mẫu. */
export function buildPages(c: ClassRoom, sessions: Session[], h: LogHeader, l: Layout): PageCells[] {
  const pages: PageCells[] = [];
  const size = l.rows.length;
  for (let p = 0; p < Math.max(1, Math.ceil(sessions.length / size)); p++) {
    const page: PageCells = {
      [l.head.subject]: h.subject.trim(),
      [l.head.lecturer]: h.lecturer.trim(),
      [l.head.subjectCode]: h.subjectCode.trim(),
      [l.head.classCode]: l.classPrefix + h.classCode.trim(),
      [l.head.page]: l.pagePrefix + String(p + 1).padStart(2, "0"),
    };
    // Mẫu gốc để ba buổi tự xuống dòng nên mỗi máy ngắt một kiểu. Ngắt dòng cố định cho mọi hàng, kể cả hàng trống.
    for (const row of l.rows) {
      if (l.partLabel >= 0) page[cellRef(row, l.partLabel)] = text(l.grid[row][l.partLabel]).replace(/\s+(?=Chiều|Tối)/g, "\n");
      if (l.cols.part !== undefined) page[cellRef(row, l.cols.part)] = boxes3(null);
    }
    sessions.slice(p * size, (p + 1) * size).forEach((s, i) => {
      const row = l.rows[i];
      const put = (f: Field, v: string | number | null | undefined) => {
        const col = l.cols[f];
        const t = v == null ? "" : String(v).trim();
        if (col !== undefined && t) page[cellRef(row, col)] = t;
      };
      const raw = (f: Field) => (l.cols[f] === undefined ? "" : String(l.grid[row][l.cols[f]!] ?? "").replace(/\r\n/g, "\n"));
      const [y, m, d] = s.date.split("-");
      const part = dayPart(s);
      const hours = hoursOf(s);
      put("day", weekday(s.date));
      put("date", `${d}/${m}/${y.slice(2)}`);
      if (part && l.cols.part !== undefined) page[cellRef(row, l.cols.part)] = boxes3(part);
      if (hours.length) put("hour", hours.reduce((t, n) => t.replace(CIRCLES[n - 1], FILLED[n - 1]), raw("hour")));
      put("total", hours.length || null);
      put("room", s.room);
      put("campus", s.campus);
      put("present", presentCount(c, s));
      put("content", s.content);
      put("note", s.note);
    });
    const total = sessions.slice(p * size, (p + 1) * size).reduce((t, s) => t + hoursOf(s).length, 0);
    if (l.sum && total) page[l.sum] = String(total);
    pages.push(page);
  }
  return pages;
}
