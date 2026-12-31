/** Chuẩn bị đề cương Word để nhập lên MyDTU. Phần này chỉ tính toán, không đụng tới trang. */
import { hoursOf } from "./logbook";
import { parseSyllabus, planContent, type Syllabus } from "./syllabus";
import type { ClassRoom } from "./types";
import { parseTerm } from "./term";
import { isoToVn, plain, today } from "./util";

/** Ô tỷ lệ trên trang Quy tắc tính điểm, giới hạn theo quy tắc của đại học (mã 5). */
export const WEIGHTS = [
  { id: "ChuyenCan", label: "Chuyên cần", min: 0, max: 20, re: /chuyen can|diem danh/ },
  { id: "PhatBieuThaoLuan", label: "Phát biểu & Thảo luận", min: 0, max: 20, re: /phat bieu|thao luan/ },
  { id: "KiemTraThuongKy", label: "Kiểm tra thường kỳ", min: 0, max: 30, re: /thuong ky/ },
  { id: "BaiTapVeNha", label: "Bài tập về nhà", min: 0, max: 30, re: /bai tap/ },
  { id: "KiemTraGiuaKy", label: "Kiểm tra giữa kỳ", min: 0, max: 25, re: /giua ky/ },
  { id: "DoAnNhom", label: "Đồ án nhóm", min: 0, max: 25, re: /(do an|du an|project|bai tap|tieu luan).*nhom|nhom.*(do an|du an)/ },
  { id: "DoAnCaNhan", label: "Đồ án cá nhân", min: 0, max: 15, re: /(do an|du an|project|tieu luan).*ca nhan|ca nhan.*(do an|du an)/ },
  { id: "ThucHanhThucTe", label: "Thực hành & Thực tế", min: 0, max: 25, re: /thuc hanh|thuc te/ },
  { id: "KiemTraCuoiKy", label: "Kiểm tra cuối kỳ", min: 20, max: 55, re: /cuoi ky|ket thuc/ },
] as const;
export type Weights = Record<string, number>;

/** Tỷ lệ của đề cương → ô trên trang. `unknown` là các cột chưa biết thuộc ô nào. */
export function toWeights(items: { name: string; weight: number }[]): { weights: Weights; unknown: string[] } {
  const weights: Weights = Object.fromEntries(WEIGHTS.map((w) => [w.id, 0]));
  const unknown: string[] = [];
  for (const i of items) {
    const p = plain(i.name);
    // Đồ án phải xét trước "bài tập", "cuối kỳ" vì tên có thể chứa cả hai.
    const w = [...WEIGHTS].sort((a, b) => Number(b.id.startsWith("DoAn")) - Number(a.id.startsWith("DoAn"))).find((x) => x.re.test(p));
    if (!w) unknown.push(`${i.name} ${i.weight}%`);
    else weights[w.id] += i.weight;
  }
  return { weights, unknown };
}

/** Quy định của trang. Có dòng nào thì chưa được lưu. */
export function weightProblems(weights: Weights): string[] {
  const problems: string[] = [];
  const sum = (...ids: string[]) => ids.reduce((t, id) => t + weights[id], 0);
  const total = sum(...WEIGHTS.map((w) => w.id));
  if (Math.abs(total - 100) > 0.001) problems.push(`Tổng tỷ lệ là ${total}%, phải đủ 100%.`);
  for (const w of WEIGHTS) if (weights[w.id] < w.min || weights[w.id] > w.max) problems.push(`${w.label} ${weights[w.id]}%, MyDTU chỉ nhận ${w.min} đến ${w.max}%.`);
  if (sum("ChuyenCan", "PhatBieuThaoLuan") > 20) problems.push("Chuyên cần cộng Phát biểu vượt 20%.");
  if (sum("KiemTraThuongKy", "BaiTapVeNha", "ThucHanhThucTe", "KiemTraGiuaKy") > 45) problems.push("Thường kỳ, Bài tập, Thực hành và Giữa kỳ cộng lại vượt 45%.");
  if (sum("DoAnCaNhan", "DoAnNhom", "KiemTraCuoiKy") !== 55) problems.push("Đồ án và Cuối kỳ cộng lại phải đúng 55%.");
  return problems;
}

/** Các chuẩn đầu ra, dạng "CLO.1: Xác định được…". */
export function readClos(raw: string[]): string[] {
  const lines = raw.map((l) => l.normalize("NFC").replace(/\s+/g, " ").trim());
  const start = lines.findIndex((l) => /^(\w{1,4} )?chuan dau ra mon hoc/.test(plain(l)));
  if (start < 0) return [];
  const out: string[] = [];
  for (const l of lines.slice(start + 1)) {
    if (/^moi quan he|^chuan dau ra mon hoc/.test(plain(l)) || l === "\u0007") break;
    const m = l.match(/^CLO\s*\.?\s*(\d{1,2})\s*[.:)–-]?\s*(\S.*)$/i);
    if (m) out.push(`CLO.${m[1]}: ${m[2]}`);
    else if (l && out.length) out[out.length - 1] += ` ${l}`; // câu bị ngắt dòng
  }
  return out;
}

export interface Lesson {
  /** yyyy-mm-dd */
  date: string;
  name: string;
  text: string;
}
/** Bài giảng cho từng buổi của lớp. Chỉ lấy buổi từ hôm nay trở đi vì trang khoá ngày đã qua. */
export function lessonsOf(c: ClassRoom, s: Syllabus, from = today()): Lesson[] {
  if (!s.topics.length) return [];
  const names = planContent(c.sessions.map((x) => hoursOf(x).length), s.topics, "chapter");
  const text = new Map(s.topics.map((t, i) => [t.label ?? `Chương ${i + 1}`, t.lines.join("; ")]));
  const seen = new Set<string>();
  return c.sessions.flatMap((x, i) => {
    const name = names[i].replace(" (tiếp theo)", "");
    // Mỗi ngày trang chỉ có một dòng bài giảng.
    if (!name || x.date < from || seen.has(x.date)) return [];
    seen.add(x.date);
    return [{ date: x.date, name, text: name.split("; ").map((n) => (text.get(n) ? `${n}: ${text.get(n)}` : n)).join("\n") }];
  });
}

export interface Draft {
  fileName: string;
  syllabus: Syllabus;
  weights: Weights;
  clos: string[];
  conts: string[];
  html: string;
  /** Cột điểm trong Word chưa biết thuộc ô nào trên MyDTU. */
  unknown: string[];
}
export function makeDraft(fileName: string, raw: string[], html: string): Draft {
  const syllabus = parseSyllabus(raw);
  const { weights, unknown } = toWeights(syllabus.items);
  return { fileName, syllabus, weights, unknown, html, clos: readClos(raw), conts: syllabus.topics.map((t, i) => `${t.label ?? `Chương ${i + 1}`}: ${t.lines.join("; ")}`) };
}
/** Học kỳ ghi trong Word khác học kỳ của lớp thì người dùng cần sửa file trước. */
export function termNote(raw: string, term: string) {
  const line = raw.match(/học\s*kỳ[^<]{0,60}?\d{4}\s*[-–]\s*\d{4}/i)?.[0];
  if (!line) return "";
  const [a, b] = [parseTerm(line), parseTerm(term)];
  return a.semester && a.year && (a.semester !== b.semester || a.year !== b.year) ? line.replace(/\s+/g, " ") : "";
}

/** Những gì đang có trên MyDTU của một lớp. */
export interface OnPage {
  approved: boolean;
  /** Mã quy tắc tính điểm, "0" là chưa chọn. */
  rule: string;
  weights: Weights;
  html: string;
  text: string;
  clos: string[];
  conts: string[];
  /** Các ngày đã có bài giảng, yyyy-mm-dd. */
  lessons: string[];
}
export interface Plan {
  /** Lưu trang Quy tắc tính điểm (tỷ lệ và nội dung đề cương). */
  main: boolean;
  replaces: boolean;
  clos: string[];
  conts: string[];
  lessons: Lesson[];
  notes: string[];
}

/** So chữ (kể cả dấu tiếng Việt), bỏ qua hoa thường, dấu câu và khoảng trắng. */
export const bare = (s: string) => s.replace(/&nbsp;/g, " ").normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/** Dòng còn thiếu. Trang đang có dòng khác với Word thì trả về null: không tự sửa, không thêm chồng lên. */
export function missing(want: string[], have: string[]): string[] | null {
  const w = new Set(want.map(bare));
  if (have.some((h) => !w.has(bare(h)))) return null;
  const h = new Set(have.map(bare));
  return want.filter((x) => !h.has(bare(x)));
}

export const wordsOf = (html: string) => bare(html.replace(/<[^>]*>/g, " ").replace(/&(amp|lt|gt|quot);/g, " "));

export function planFor(d: Draft, now: OnPage, c: ClassRoom, from = today()): Plan {
  const notes: string[] = [];
  const sameWeights = WEIGHTS.every((w) => (now.weights[w.id] ?? 0) === d.weights[w.id]);
  const main = !(sameWeights && now.rule !== "0" && bare(now.text) === wordsOf(d.html));
  const pick = (what: string, want: string[], have: string[]) => {
    const m = missing(want, have);
    if (m) return m;
    notes.push(`${what} trên MyDTU đang khác file Word (${have.length} dòng), ứng dụng để nguyên. Hãy tự sửa hoặc xoá dòng cũ trên MyDTU rồi kiểm tra lại.`);
    return [];
  };
  const all = lessonsOf(c, d.syllabus, from);
  const past = c.sessions.filter((s) => s.date < from).length;
  if (past) notes.push(`${past} buổi đã qua, MyDTU không cho nhập bài giảng.`);
  const kept = all.filter((l) => now.lessons.includes(l.date));
  if (kept.length) notes.push(`${kept.length} ngày đã có bài giảng trên MyDTU, được giữ nguyên.`);
  return { main, replaces: main && !!now.text.trim(), clos: pick("Chuẩn đầu ra (CLO)", d.clos, now.clos), conts: pick("Nội dung, đề mục (CONT)", d.conts, now.conts), lessons: all.filter((l) => !now.lessons.includes(l.date)), notes };
}
export const steps = (p: Plan) => Number(p.main) + p.clos.length + p.conts.length + p.lessons.length;
export const planText = (p: Plan) =>
  [p.main && (p.replaces ? "thay tỷ lệ điểm và nội dung đề cương" : "tỷ lệ điểm và nội dung đề cương"), p.clos.length && `${p.clos.length} CLO`, p.conts.length && `${p.conts.length} CONT`, p.lessons.length && `${p.lessons.length} bài giảng (${isoToVn(p.lessons[0].date)} đến ${isoToVn(p.lessons[p.lessons.length - 1].date)})`].filter(Boolean).join(", ");
