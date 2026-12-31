/** Đề cương môn học: nhận ra cơ cấu điểm và chương trình học, rồi chia nội dung vào từng buổi. */
import { makeColumn } from "./classroom";
import { classKind, CONTENT_FITS, creditInfo, defaultHeader, hoursOf } from "./logbook";
import { findSubject, splitCode } from "./subjects";
import { parseTerm } from "./term";
import type { ClassRoom, Column } from "./types";
import { plain } from "./util";

export interface Item {
  name: string;
  weight: number;
  /** Do trường nhập điểm nên không cần cột trong sổ của giảng viên. */
  school: boolean;
}
export interface Topic {
  hours: number;
  /** Mỗi dòng là một ý của nội dung, thường chỉ có một. */
  lines: string[];
  /** "Chương 2". Đề cương lưu từ bản 1.2.0 chưa có, khi đó đánh số theo thứ tự. */
  label?: string;
}
/** Ghi vào sổ chỉ số chương, hay nội dung của chương. */
export type ContentMode = "chapter" | "text";
export interface Syllabus {
  /** "IB 404", rỗng nếu không thấy. */
  code: string;
  title: string;
  credits: Record<string, number>;
  items: Item[];
  topics: Topic[];
}

const CELL = "\u0007";
const clean = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim();
const number = (s: string) => Number(s.replace(",", "."));

const SCORES = /^(\w{1,4} )?co cau (danh gia|diem)|^(\w{1,4} )?(hinh thuc|phuong phap|tieu chi) danh gia\b/;
const TOPICS = /^(\w{1,4} )?(noi dung de muc|noi dung chi tiet|noi dung (mon hoc|hoc phan)|ke hoach giang day|lich trinh giang day)/;
const OUTCOMES = /^(\w{1,4} )?(chuan dau ra|muc tieu)/;

/** Trường nhập điểm thi cuối kỳ. Đồ án, bài nhóm cuối kỳ và môn hướng nghiệp thì giảng viên nhập. */
export function bySchool(name: string, career: boolean) {
  const p = plain(name);
  return !career && /cuoi ky|ket thuc|final/.test(p) && !/do an|du an|project|nhom|thu hoach|bao cao|san pham|tieu luan/.test(p);
}
/** Cột thi cuối kỳ, khi giảng viên có nhập, mang tên giống phiếu kê và hệ thống. */
const columnName = (name: string) => (bySchool(name, false) ? "Kết thúc học phần" : name);

export function isCareer(code: string, title: string) {
  return /^DTE\b/i.test(code) || plain(`${title} ${findSubject(code)?.name ?? ""}`).includes("huong nghiep");
}

/** Các ô (hoặc đoạn ngoài bảng) sau tiêu đề khớp `head`, đến hết hoặc đến tiêu đề khớp `stop`. */
function cellsAfter(lines: string[], head: RegExp, stop: RegExp[]): string[][] {
  const start = lines.findIndex((l) => head.test(plain(l)));
  if (start < 0) return [];
  const out: string[][] = [[]];
  for (const l of lines.slice(start + 1)) {
    if (l === CELL) out.push([]);
    else if (stop.some((x) => x.test(plain(l)))) break;
    else if (l) out[out.length - 1].push(l);
  }
  return out.filter((c) => c.length);
}

function readItems(lines: string[]): Omit<Item, "school">[] {
  const cells = cellsAfter(lines, SCORES, [OUTCOMES, TOPICS]);
  const out: Omit<Item, "school">[] = [];
  const add = (name: string, value: string) => {
    // "Chuyên cần (qua Hỏi đáp tức thì)" → "Chuyên cần", cho giống tên cột trên hệ thống.
    const short = clean(name.replace(/\([^)]*\)/g, " ")).replace(/^[\d.)•\-–+*\s]+|[\s:.–-]+$/g, "");
    const weight = number(value);
    if (short && weight > 0 && weight <= 100) out.push({ name: short, weight });
  };
  let name = "";
  for (const c of cells) {
    const all = c.join(" ");
    const value = all.match(/^(\d+(?:[.,]\d+)?)\s*%?$/);
    if (/^(tong|total)\b/.test(plain(all))) break;
    if (value) {
      if (name) add(name, value[1]);
      name = "";
    } else if (c.some((l) => /\d\s*%/.test(l))) {
      // Tên và tỷ lệ nằm chung một đoạn: "Chuyên cần: 10%".
      for (const l of c) {
        if (/^(tong|total)\b/.test(plain(l))) break;
        const m = l.match(/^(.*?\D)\s*(\d+(?:[.,]\d+)?)\s*%/);
        if (m) add(m[1], m[2]);
      }
    } else if (!/^(hinh thuc|phuong phap|tieu chi)( danh gia)?$|^(ty le|trong so|diem|ghi chu|stt|tt)$/.test(plain(all))) name = all;
    // Đủ 100% là hết bảng, phần sau là bảng khác.
    if (out.reduce((t, x) => t + x.weight, 0) >= 100) break;
  }
  return out;
}

/** "CONT. 2", "Chương II", "2" → "Chương 2". */
function readLabel(cell: string | undefined, whole: boolean) {
  const m = plain(cell ?? "").match(whole ? /^(cont|chuong|bai|phan)? ?(\d{1,2}|[ivx]{1,4})$/ : /^(chuong|bai|phan) (\d{1,2}|[ivx]{1,4})\b/);
  return m ? `${m[1] === "bai" ? "Bài" : m[1] === "phan" ? "Phần" : "Chương"} ${m[2].toUpperCase()}` : undefined;
}

function readTopics(lines: string[]): Topic[] {
  const cells = cellsAfter(lines, TOPICS, [SCORES, OUTCOMES]);
  const DURATION = /^(\d+(?:[.,]\d+)?)\s*(gio|tiet|h|hours?|hrs?)\b/;
  const time = (c: string[]) => plain(c[0].replace(/,/g, ".").replace(/\./g, "x")).replace(/x/g, ".").match(DURATION);
  const first = cells.findIndex(time);
  if (first < 0) return [];
  // Cột chủ đề đứng trước hay sau cột thời lượng thì nhìn vào hàng tiêu đề.
  const head = cells.slice(0, first).map((c) => plain(c.join(" ")));
  const subject = head.findIndex((h) => /^(chu de|noi dung( chi tiet| giang day| bai hoc)?|ten bai)$/.test(h));
  const length = head.findIndex((h) => /^(thoi luong|so gio|so tiet|thoi gian)/.test(h));
  const step = subject >= 0 && length >= 0 && subject < length ? -1 : 1;
  const out: Topic[] = [];
  cells.forEach((c, i) => {
    const m = time(c);
    const cell = m && cells[i + step];
    if (!cell || time(cell)) return;
    const text = cell.map((l) => l.replace(/^[•\-–+*▪➢\s]+/, "").replace(/[\s;.]+$/, "")).filter((l) => l && !/^\[(text|ref)/i.test(l));
    if (text.length && number(m[1]) > 0) {
      const label = readLabel(text[0], false) ?? readLabel(cells[step > 0 ? i - 1 : i - 2]?.join(" "), true) ?? `Chương ${out.length + 1}`;
      out.push({ hours: number(m[1]), lines: text, label });
    }
  });
  return out;
}

/** `raw` là các đoạn văn của file Word, có dấu hết ô "\u0007". */
export function parseSyllabus(raw: string[]): Syllabus {
  const lines = raw.map((l) => (l === CELL ? l : clean(l)));
  let code = "";
  let title = "";
  for (const l of lines) {
    // "IB 404 – NGHIỆP VỤ XUẤT NHẬP KHẨU". Môn học trước cũng viết kiểu này nên chỉ lấy dòng đầu tiên.
    const m = l.match(/^((?:[A-Z]{2,5}-)?[A-Z]{2,5}[\s-]?\d{3})\s*[–—:-]\s*(\S.*)$/);
    if (!m) continue;
    const x = splitCode(m[1])!;
    code = `${x.code} ${x.number}`;
    title = m[2];
    break;
  }
  const credits: Record<string, number> = {};
  for (const l of lines) for (const m of l.matchAll(/\b(LEC|LAB|DIS|WOR|DEM|STD|CON|FLD|CLC|INT|PRJ)\b\s*:?\s*(\d+)\s*tín chỉ/gi)) credits[m[1].toUpperCase()] ??= Number(m[2]);
  const career = isCareer(code, title);
  const items = readItems(lines).map((x) => ({ ...x, name: career ? columnName(x.name) : x.name, school: bySchool(x.name, career) }));
  const topics = readTopics(lines);
  if (!items.length && !topics.length) throw new Error("Không nhận ra cơ cấu đánh giá hay nội dung môn học trong file. Hãy kiểm tra lại có đúng là đề cương môn học không.");
  return { code, title, credits, items, topics };
}

/** Trang "Nhập Đề cương" trên MyDTU: chữ của đề cương, từng bảng riêng, và các ô tỷ lệ điểm. */
export interface SyllabusPage {
  /** Như file Word: mỗi đoạn một dòng, có dấu hết ô. */
  lines: string[];
  /** Bảng → hàng → ô → các dòng trong ô. */
  tables: string[][][][];
  weights: { name: string; weight: number }[];
  approved: boolean;
}

/** `code`, `title` là của lớp trên MyDTU, vì chữ trong đề cương có thể thiếu mã môn. Trả về null khi trang chưa có đề cương. */
export function syllabusFromPage(p: SyllabusPage, code: string, title: string): Syllabus | null {
  const head = (t: string[][][], re: RegExp) => t.slice(0, 2).some((row) => re.test(plain(row.map((c) => c.join(" ")).join(" "))));
  const find = (...all: RegExp[]) => p.tables.filter((t) => all.every((re) => head(t, re)));
  // Tìm bảng theo chữ ở hàng đầu; mỗi môn có số bảng và thứ tự khác nhau.
  const topics = find(/thoi luong|so gio|so tiet/, /chu de|noi dung/);
  const scores = find(/hinh thuc danh gia|phuong phap danh gia|tieu chi danh gia/, /diem|ty le|trong so/);
  const cells = (t: string[][][]) => t.flatMap((row) => row.flatMap((c) => [...c, CELL]));
  const read = (raw: string[]) => {
    try {
      return parseSyllabus(raw);
    } catch {
      return null;
    }
  };
  const whole = read(p.lines);
  // Bảng chuẩn đầu ra cũng có thể nhắc tới hình thức đánh giá: lấy bảng đầu tiên đọc ra được số liệu.
  const t = topics.map((x) => read(["Nội dung đề mục", ...cells(x)])).find((x) => x?.topics.length);
  const s = scores.map((x) => read(["Cơ cấu đánh giá", ...cells(x)])).find((x) => x?.items.length);
  const x = splitCode(code);
  const career = isCareer(code, title);
  const full = (l: { weight: number }[]) => Math.abs(l.reduce((n, i) => n + i.weight, 0) - 100) < 0.01;
  const wrap = (l: { name: string; weight: number }[]): Item[] => l.map((i) => ({ name: career ? columnName(i.name) : i.name, weight: i.weight, school: bySchool(i.name, career) }));
  const tried = [s?.items ?? [], whole?.items ?? []];
  const items = tried.find(full) ?? (full(p.weights) ? p.weights : (tried.find((l) => l.length) ?? p.weights));
  const out: Syllabus = {
    code: x ? `${x.code} ${x.number}` : (whole?.code ?? ""),
    title: title || whole?.title || "",
    credits: whole?.credits ?? {},
    items: wrap(items),
    topics: t ? t.topics : (whole?.topics ?? []),
  };
  return out.items.length || out.topics.length ? out : null;
}

const isAttendance = (name: string) => /chuyen can|diem danh/.test(plain(name));

/** "Kiểm tra Giữa kỳ" và "Giữa kỳ" là một cột; "Thực hành & Thực tế" trên MyDTU là "Thực hành". */
const core = (name: string) => plain(name).replace(/^(bai |diem )?(kiem tra |thi )?/, "").replace(/^thuc hanh\W+(va )?thuc te$/, "thuc hanh") || plain(name);
export const sameName = (a: string, b: string) => core(a) === core(b);

/**
 * Thêm các cột theo đề cương. Cột đã có (cùng tên, hoặc cùng là chuyên cần) chỉ đổi trọng số,
 * nên điểm và cách tính không bị ảnh hưởng. Cột khác của lớp giữ nguyên.
 */
export function addColumns(columns: Column[], items: Pick<Item, "name" | "weight">[]) {
  for (const x of items) {
    const name = columnName(x.name);
    const same = columns.find((c) => plain(c.name) === plain(name)) ?? columns.find((c) => sameName(c.name, name)) ?? (isAttendance(name) ? columns.find((c) => c.kind === "attendance") : undefined);
    if (same) {
      same.weight = x.weight;
      continue;
    }
    const col = makeColumn(name, x.weight, isAttendance(name) ? "attendance" : "manual");
    if (/\bnhom\b/.test(plain(name))) col.byGroup = true;
    columns.push(col);
  }
}

const labelOf = (t: Topic, i: number) => t.label ?? `Chương ${i + 1}`;
const AGAIN = " (tiếp theo)";

/**
 * Nội dung cho từng buổi, theo số giờ của buổi và thời lượng của từng nội dung.
 * Chế độ "text": buổi nào ghi đủ nội dung thì tràn ô của sổ thì buổi đó chỉ ghi số chương.
 * Tổng giờ của lịch và đề cương lệch nhau thì co giãn đều, nên nội dung nào cũng có buổi.
 */
export function planContent(hours: number[], topics: Topic[], mode: ContentMode = "text"): string[] {
  const total = topics.reduce((t, x) => t + x.hours, 0);
  const length = hours.map((h) => h || 1);
  const scale = length.reduce((a, b) => a + b, 0) / total;
  let at = 0;
  const units = topics.flatMap((t, n) => (mode === "chapter" ? [labelOf(t, n)] : t.lines).map((text, _, all) => {
    const from = at;
    at += (t.hours * scale) / all.length;
    return { text, label: labelOf(t, n), from, to: at };
  }));
  let start = 0;
  let before: (typeof units)[number] | undefined;
  return length.map((len) => {
    const end = start + len;
    const mine = units.filter((u) => {
      const both = Math.min(end, u.to) - Math.max(start, u.from);
      return both > 0 && both >= Math.min(1, len / 2, (u.to - u.from) / 2) - 1e-6;
    });
    start = end;
    const again = mine.length === 1 && mine[0] === before;
    before = mine[mine.length - 1];
    const text = mine.map((u) => u.text).join("; ");
    if (text.length > CONTENT_FITS) return [...new Set(mine.map((u) => u.label))].join("; ") + (again ? AGAIN : "");
    return again && text.length + AGAIN.length <= CONTENT_FITS ? text + AGAIN : text;
  });
}

/** Nội dung do ứng dụng điền từ đề cương lớp đang dùng, người dùng chưa sửa. */
function filled(topics: Topic[], content: string) {
  let left = content.replace(AGAIN, "");
  const known = topics.flatMap((t, i) => [...t.lines, labelOf(t, i)]).sort((a, b) => b.length - a.length);
  for (const x of known) left = left.split(x).join("");
  return !/[^;\s]/.test(left);
}

/** Buổi có nội dung do người dùng tự viết, nên không tự thay. */
export const isWritten = (c: ClassRoom, s: ClassRoom["sessions"][number]) => !!s.content?.trim() && !filled(c.syllabus?.topics ?? [], s.content);

/** Kiểu đang ghi trong sổ của lớp; null khi chưa có buổi nào được điền từ đề cương. */
export function contentMode(c: ClassRoom): ContentMode | null {
  const auto = c.sessions.filter((s) => s.content?.trim() && c.syllabus && !isWritten(c, s));
  if (!auto.length) return null;
  const labels = c.syllabus!.topics.map((t, i) => ({ lines: [], hours: 0, label: labelOf(t, i) }));
  return auto.every((s) => filled(labels, s.content!)) ? "chapter" : "text";
}

/** Đổi kiểu ghi cho các buổi đã điền từ đề cương; buổi tự viết và buổi trống giữ nguyên. */
export function switchContent(c: ClassRoom, mode: ContentMode) {
  if (!c.syllabus) return;
  const plan = planContent(c.sessions.map((s) => hoursOf(s).length), c.syllabus.topics, mode);
  c.sessions.forEach((s, i) => void (s.content?.trim() && !isWritten(c, s) && (s.content = plan[i])));
}

/** Nội dung sẽ ghi vào từng buổi của lớp. null = buổi đã có nội dung tự viết và được giữ nguyên. */
export function previewContent(c: ClassRoom, topics: Topic[], overwrite: boolean, mode: ContentMode = "text"): (string | null)[] {
  if (!topics.length) return c.sessions.map(() => null);
  const plan = planContent(c.sessions.map((s) => hoursOf(s).length), topics, mode);
  return c.sessions.map((s, i) => (!overwrite && isWritten(c, s) ? null : plan[i]));
}

export interface ApplyOptions {
  items: Pick<Item, "name" | "weight">[];
  content: boolean;
  overwrite: boolean;
  mode?: ContentMode;
}

export function applySyllabus(c: ClassRoom, s: Syllabus, o: ApplyOptions) {
  addColumns(c.columns, o.items);
  if (o.content) previewContent(c, s.topics, o.overwrite, o.mode).forEach((t, i) => void (t && (c.sessions[i].content = t)));
  c.syllabus = s;
  // Môn không có trong danh mục của ứng dụng thì lấy số tín chỉ ghi trong đề cương.
  if (creditInfo(c).credits === undefined) {
    const all = Object.values(s.credits);
    const n = s.credits[c.kind ?? ""] ?? (all.length === 1 ? all[0] : undefined);
    if (n) c.credits = n;
  }
}

/** Đề cương trống trên MyDTU vẫn có thể đọc ra tỷ lệ điểm; chỉ tính là có khi đã có nội dung. */
export const hasSyllabus = (s?: Syllabus) => !!s?.topics.length;

/** Lớp có học đúng môn của đề cương không. Không đủ thông tin thì coi như đúng. */
export function sameSubject(s: Pick<Syllabus, "code">, subjectCode: string) {
  const x = splitCode(subjectCode);
  return !s.code || !x || `${x.code} ${x.number}` === s.code;
}

/**
 * Lớp có thể cho mượn đề cương: cùng môn, cùng loại hình (LAB không dùng nội dung của LEC), đang dạy hoặc cùng năm học.
 * `classes` xếp lớp mới trước nên lớp gần nhất được chọn; ưu tiên lớp đang dạy.
 */
export function similarClass(classes: ClassRoom[], code: string, kind: string, term: string): ClassRoom | undefined {
  const x = splitCode(code);
  if (!x?.number) return undefined;
  const year = parseTerm(term).year;
  const found = classes.filter((c) => {
    const k = classKind(c);
    return !!c.syllabus && defaultHeader(c, "").subjectCode === `${x.code} ${x.number}` && (!k || !kind || k === kind) && (!c.archived || (!!year && parseTerm(c.term).year === year));
  });
  return found.find((c) => !c.archived) ?? found[0];
}
