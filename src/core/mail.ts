/** Email sinh viên và thư gửi từ ứng dụng. Việc gửi nằm ở src-tauri/google/src/mail.rs. */
import { groupsOf, matchRows, membersOf } from "./groups";
import { attendance, gradeOf, scoreStudent } from "./score";
import type { ClassRoom, Group, MailRecord, Student } from "./types";
import { findEmail, fmt, isoToVn } from "./util";

export const fullName = (s: Student) => `${s.last} ${s.first}`.trim();

/** Cùng quy tắc với mail.rs. */
export const validEmail = (x: string) =>
  x.length <= 254 && /^[a-z0-9!#$%&'*+\-/=?^_`{|}~]+(\.[a-z0-9!#$%&'*+\-/=?^_`{|}~]+)*@[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(x);

const COMMON = ["gmail.com", "yahoo.com", "yahoo.com.vn", "outlook.com", "outlook.com.vn", "hotmail.com", "icloud.com"];
const REAL = new Set([...COMMON, "mail.com", "ymail.com", "gmx.com", "live.com", "zoho.com", "proton.me"]);
function distance(a: string, b: string) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}
/** Tên miền gần giống một tên miền quen thuộc thì nhiều khả năng là gõ nhầm. */
export function suggest(email: string): string | null {
  const [user, host] = email.toLowerCase().split("@");
  if (!host || REAL.has(host) || host.endsWith(".edu.vn")) return null;
  const near = COMMON.map((d) => ({ d, n: distance(host, d) })).sort((a, b) => a.n - b.n)[0];
  return near.n <= 2 ? `${user}@${near.d}` : null;
}

export interface Issue {
  kind: "missing" | "bad" | "typo" | "twice";
  text: string;
  /** Địa chỉ nên dùng thay. */
  fix?: string;
}
/** Người đang học có email cần xem lại. Thiếu hoặc sai dạng thì không gửi được; hai loại còn lại chỉ nhắc. */
export function issues(c: ClassRoom): Map<string, Issue> {
  const out = new Map<string, Issue>();
  const active = c.students.filter((s) => s.status === "active");
  const users = new Map<string, Student[]>();
  for (const s of active) if (s.email) users.set(s.email.toLowerCase(), [...(users.get(s.email.toLowerCase()) ?? []), s]);
  for (const s of active) {
    if (!s.email) out.set(s.id, { kind: "missing", text: "Chưa có email" });
    else if (!validEmail(s.email)) out.set(s.id, { kind: "bad", text: "Email không đúng dạng" });
    else {
      const fix = suggest(s.email);
      const others = users.get(s.email.toLowerCase())!.filter((x) => x !== s);
      if (fix) out.set(s.id, { kind: "typo", text: `Có phải ${fix}?`, fix });
      else if (others.length) out.set(s.id, { kind: "twice", text: `Trùng với ${others.map(fullName).join(", ")}` });
    }
  }
  return out;
}
export const reachable = (s: Student) => !!s.email && validEmail(s.email);

export function setEmail(c: ClassRoom, id: string, raw: string) {
  const s = c.students.find((x) => x.id === id);
  if (!s) return;
  const v = findEmail(raw) || raw.trim();
  if (v) s.email = v;
  else delete s.email;
}

export interface PastedEmails {
  rows: { id: string; email: string }[];
  /** Số người đang có email khác, sẽ được thay. */
  replaced: number;
  skipped: string[];
}
/** Đọc bảng dán từ Excel hoặc Google Form: mỗi dòng có mã sinh viên (hoặc họ tên) và email, thứ tự cột tuỳ ý. */
export function parseEmails(c: ClassRoom, raw: string): PastedEmails {
  const { found, skipped } = matchRows(c, raw);
  // Một người điền nhiều lần thì lấy dòng cuối.
  const last = new Map<string, string>();
  for (const { s, email } of found) {
    if (email) last.set(s.id, email);
    else skipped.push(`${fullName(s)} (không có email)`);
  }
  const rows = [...last].map(([id, email]) => ({ id, email }));
  return { rows, skipped, replaced: rows.filter((r) => { const now = c.students.find((s) => s.id === r.id)!.email; return !!now && now !== r.email; }).length };
}

/** Nhóm trưởng của các nhóm. Nhóm chưa có nhóm trưởng (hoặc người đó đã huỷ lớp, đã chuyển nhóm) được trả về riêng, không gửi thay cho ai khác. */
export function leadersOf(c: ClassRoom, teams: string[]): { leaders: Student[]; without: Group[] } {
  const leaders: Student[] = [];
  const without: Group[] = [];
  for (const g of groupsOf(c)) {
    if (!teams.includes(g.id)) continue;
    const s = membersOf(c, g.id).find((x) => x.id === g.leader);
    if (s) leaders.push(s);
    else without.push(g);
  }
  return { leaders, without };
}
export const isLeader = (c: ClassRoom, s: Student) => groupsOf(c).some((g) => g.id === s.group && g.leader === s.id);

/** Buổi gần nhất đã điểm danh và những người nghỉ buổi đó, kể cả có phép. */
export function absentLast(c: ClassRoom) {
  const session = [...c.sessions].reverse().find((s) => s.taken);
  const marks = session ? c.marks[session.id] ?? {} : {};
  return { session, ids: c.students.filter((s) => s.status === "active" && (marks[s.id] === "absent" || marks[s.id] === "excused")).map((s) => s.id) };
}
export const atLimit = (c: ClassRoom) =>
  c.rules.warnAt > 0 ? c.students.filter((s) => s.status === "active" && attendance(c, s).actual >= c.rules.warnAt - 1e-9).map((s) => s.id) : [];

/** Các chỗ tự điền theo từng người, viết trong thư là {Tên}. */
export const FIELDS = ["Tên", "Họ tên", "Mã sinh viên", "Lớp", "Nhóm", "Đề tài", "Số buổi vắng", "Ngày vắng", "Chuyên cần", "Bảng điểm"];
export const scoreFields = (c: ClassRoom) => c.columns.map((x) => `Điểm ${x.name}`);

const dates = (list: { date: string }[]) => list.map((x) => isoToVn(x.date).slice(0, 5)).join(", ");
/** Tình hình đi học của một người, mỗi ý một dòng. */
function attendanceReport(c: ClassRoom, s: Student): string {
  const seen = c.sessions.filter((x) => x.taken && !(s.joined && x.date < s.joined));
  const of = (mark: string) => c.sessions.filter((x) => !(s.joined && x.date < s.joined) && c.marks[x.id]?.[s.id] === mark);
  const line = (label: string, list: typeof seen) => (list.length ? [`- ${label}: ${list.length} buổi (${dates(list)})`] : []);
  const away = [...line("Vắng không phép", of("absent")), ...line("Vắng có phép", of("excused")), ...line("Đi muộn", of("late"))];
  const free = attendance(c, s).waived.length;
  return [`- Số buổi đã điểm danh: ${seen.length}`, ...(away.length ? away : ["- Tình hình: Đi học đầy đủ, đúng giờ"]), ...(free ? [`- Được miễn trừ điểm: ${free} buổi`] : [])].join("\n");
}
/** Mọi cột điểm của một người, kèm điểm từng bài, điểm cộng và tổng. */
function scoreReport(c: ClassRoom, s: Student): string {
  const r = scoreStudent(c, s);
  const none = "chưa có điểm";
  const lines = c.columns.flatMap((x) => {
    const cell = r.cells[x.id];
    const plus = cell.final !== null && cell.gain > 1e-9 ? `, đã gồm ${fmt(cell.gain)} điểm cộng` : "";
    const head = `- ${x.name} (${fmt(x.weight)}%): ${cell.final === null ? none : `${fmt(cell.final)}/${fmt(x.max)}${plus}`}`;
    return [head, ...(x.kind === "average" ? x.parts.map((p) => `   + ${p.name}: ${fmt(gradeOf(c, p, s)) || none}`) : [])];
  });
  const weight = c.columns.reduce((t, x) => (r.cells[x.id].final === null ? t : t + x.weight), 0);
  // Chưa đủ 100% thì nói rõ tổng này mới tính tới đâu, để sinh viên không hiểu là điểm cuối cùng.
  if (weight > 0) lines.push(r.complete && Math.abs(weight - 100) < 0.01 ? `Tổng điểm: ${fmt(r.total)}/10` : `Tổng tạm tính: ${fmt(r.total)} trên tối đa ${fmt(weight / 10)} (mới gồm các cột chiếm ${fmt(weight)}%)`);
  return lines.join("\n");
}

export function valuesOf(c: ClassRoom, s: Student): Record<string, string> {
  const g = groupsOf(c).find((x) => x.id === s.group);
  const missed = c.sessions.filter((x) => !(s.joined && x.date < s.joined) && ["absent", "excused"].includes(c.marks[x.id]?.[s.id]));
  const score = scoreStudent(c, s);
  return {
    "Tên": s.first,
    "Họ tên": fullName(s),
    "Mã sinh viên": s.id,
    "Lớp": c.code || c.name,
    "Nhóm": g?.name ?? "",
    "Đề tài": g?.topic ?? "",
    "Số buổi vắng": String(missed.length),
    "Ngày vắng": missed.map((x) => isoToVn(x.date).slice(0, 5) + (c.marks[x.id][s.id] === "excused" ? " (có phép)" : "")).join(", "),
    "Chuyên cần": attendanceReport(c, s),
    "Bảng điểm": scoreReport(c, s),
    ...Object.fromEntries(c.columns.map((x) => [`Điểm ${x.name}`, fmt(score.cells[x.id].final)])),
  };
}

const SLOT = /\{([^{}\n]+)\}/g;
export const slotsIn = (text: string) => [...new Set([...text.matchAll(SLOT)].map((m) => m[1].trim()))];
export const fill = (text: string, values: Record<string, string>) => text.replace(SLOT, (all, k: string) => values[k.trim()] ?? all);

export interface Draft {
  subject: string;
  body: string;
}
export interface Ready {
  student: Student;
  email: string;
  subject: string;
  body: string;
  values: Record<string, string>;
  /** Những chỗ người này không có gì để điền. */
  blank: string[];
}
/** Thư cho từng người, đúng như sẽ gửi. Bỏ qua người chưa có email gửi được. */
export function compose(c: ClassRoom, people: Student[], d: Draft): Ready[] {
  const used = slotsIn(`${d.subject}\n${d.body}`);
  return people.filter(reachable).map((student) => {
    const all = valuesOf(c, student);
    const values = Object.fromEntries(used.filter((k) => k in all).map((k) => [k, all[k]]));
    const blank = Object.keys(values).filter((k) => !values[k]);
    // Bảng điểm vẫn gửi được khi thiếu cột, nhưng người gửi cần biết trước.
    if (values["Bảng điểm"] !== undefined) blank.push(...c.columns.map((x) => `Điểm ${x.name}`).filter((k) => !all[k] && !blank.includes(k)));
    return { student, email: student.email!, subject: fill(d.subject, values).trim(), body: fill(d.body, values), values, blank };
  });
}
/** Lý do chưa gửi được nội dung này, hoặc null. */
export function draftProblem(c: ClassRoom, d: Draft): string | null {
  if (!d.subject.trim()) return "Chưa có tiêu đề.";
  if (!d.body.trim()) return "Chưa có nội dung.";
  const all = `${d.subject}\n${d.body}`;
  const todo = all.match(/\[điền [^\]\n]*\]/);
  if (todo) return `Còn chỗ chưa điền: ${todo[0]}`;
  const known = new Set([...FIELDS, ...scoreFields(c)]);
  const odd = slotsIn(all).find((k) => !known.has(k));
  return odd ? `Ứng dụng không biết chỗ tự điền {${odd}}. Hãy bấm nút ở hàng “Chèn”, hoặc xoá dấu { }.` : null;
}

export interface MailTemplate extends Draft {
  name: string;
  /** Mẫu viết cho nhóm trưởng. */
  leaders?: boolean;
}
export function templates(c: ClassRoom, lecturer: string): MailTemplate[] {
  const sign = `\n\n${lecturer.trim() || `Giảng viên môn ${c.name}`}`;
  return [
    { name: "Thông báo chung", subject: "[{Lớp}] Thông báo: [điền nội dung]", body: `Chào {Tên},\n\n[điền nội dung thông báo]${sign}` },
    { name: "Nhắc nộp bài", subject: "[{Lớp}] Nhắc nộp [điền tên bài]", body: `Chào {Tên},\n\nEm nhớ nộp [điền tên bài] trước [điền hạn nộp].\nCó vướng mắc gì, em trả lời thẳng thư này nhé.${sign}` },
    { name: "Nhắc nhóm trưởng nộp bài", leaders: true, subject: "[{Lớp}] {Nhóm}: nhắc nộp [điền tên bài]", body: `Chào {Tên},\n\nEm nhắc các bạn trong {Nhóm} nộp [điền tên bài] trước [điền hạn nộp].\nCó vướng mắc gì, em trả lời thẳng thư này nhé.${sign}` },
    { name: "Tổng kết cuối môn", subject: `[{Lớp}] Kết quả học tập môn ${c.name.replace(/[{}]/g, "")}`, body: `Chào {Họ tên} ({Mã sinh viên}),\n\nMôn học đã kết thúc. Dưới đây là kết quả của em trong lớp {Lớp}.\n\nCHUYÊN CẦN\n{Chuyên cần}\n\nĐIỂM\n{Bảng điểm}\n\nEm kiểm tra lại giúp. Nếu thấy chỗ nào chưa đúng, em trả lời thẳng thư này trước [điền hạn phản hồi].${sign}` },
    { name: "Cảnh báo vắng", subject: "[{Lớp}] Nhắc về số buổi vắng", body: `Chào {Tên},\n\nTính đến nay em đã vắng {Số buổi vắng} buổi của lớp {Lớp} ({Ngày vắng}). Em sắp xếp đi học đầy đủ các buổi còn lại nhé.\nNếu có lý do hoặc thấy số liệu chưa đúng, em trả lời thẳng thư này.${sign}` },
  ];
}

/** Ghi hoặc cập nhật một đợt thư. */
export function putMail(c: ClassRoom, m: MailRecord) {
  const all = (c.mails ??= []);
  const i = all.findIndex((x) => x.id === m.id);
  if (i < 0) all.push(m);
  else all[i] = m;
}
/** Những người được gửi tiếp trong đợt mới thì rút khỏi đợt cũ, để mỗi người chỉ nằm ở một nơi. */
export function takeOver(c: ClassRoom, from: string, ids: string[]) {
  const m = c.mails?.find((x) => x.id === from);
  if (!m) return;
  m.to = m.to.filter((t) => t.state === "sent" || !ids.includes(t.id));
  if (!m.to.length) c.mails = c.mails!.filter((x) => x !== m);
}
/** Thư gần nhất đã gửi được cho một người. */
export const lastMail = (c: ClassRoom, id: string) =>
  (c.mails ?? []).reduce<MailRecord | null>((best, m) => (m.to.some((t) => t.id === id && t.state === "sent") && (!best || m.at > best.at) ? m : best), null);
export const titleOf = (m: MailRecord, id?: string) => fill(m.subject, m.to.find((t) => t.id === id)?.values ?? m.to[0]?.values ?? {});
