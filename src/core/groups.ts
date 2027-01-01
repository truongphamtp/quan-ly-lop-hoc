/** Nhóm sinh viên: một cách chia cho cả kỳ. Mỗi sinh viên thuộc nhiều nhất một nhóm. */
import { gradeOf } from "./score";
import type { Cell, ClassRoom, Column, Group, Sheet, Student } from "./types";
import { findEmail, newId, plain } from "./util";

export interface Input {
  id: string;
  name: string;
  byGroup?: boolean;
}
/** Các chỗ nhập điểm của một cột: chính cột đó, hoặc từng bài của cột trung bình. */
export const inputsOf = (col: Column): Input[] => (col.kind === "manual" ? [col] : col.kind === "average" ? col.parts : []);
const groupInputs = (c: ClassRoom) => c.columns.flatMap(inputsOf).filter((x) => x.byGroup);

export const groupsOf = (c: ClassRoom) => c.groups ?? [];
/** Người đang học trong nhóm; không có mã nhóm thì là những người chưa có nhóm. */
export function membersOf(c: ClassRoom, id: string | null) {
  const known = new Set(groupsOf(c).map((g) => g.id));
  return c.students.filter((s) => s.status === "active" && (id ? s.group === id : !s.group || !known.has(s.group)));
}

/** Thứ tự hiện danh sách: theo STT của lớp, hoặc gom từng nhóm. */
export type Order = "stt" | "nhom";
/** Xếp theo thứ tự nhóm, trong nhóm giữ STT, người chưa có nhóm ở cuối. */
export function arrange<T>(c: ClassRoom, order: Order, rows: T[], student: (x: T) => Student): T[] {
  if (order === "stt") return rows;
  const rank = new Map(groupsOf(c).map((g, i) => [g.id, i]));
  const of = (x: T) => rank.get(student(x).group ?? "") ?? rank.size;
  return rows.map((x, i) => ({ x, i })).sort((a, b) => of(a.x) - of(b.x) || a.i - b.i).map((r) => r.x);
}

/** Chuyển sinh viên sang nhóm khác. Điểm đã có mà nhóm mới chưa có thì giữ lại thành điểm riêng, không để mất. */
export function moveTo(c: ClassRoom, ids: string[], group: string | null) {
  const inputs = groupInputs(c);
  for (const s of c.students) {
    if (!ids.includes(s.id) || (s.group ?? null) === group) continue;
    const before = inputs.map((x) => gradeOf(c, x, s));
    const old = groupsOf(c).find((g) => g.id === s.group);
    if (old?.leader === s.id) delete old.leader;
    if (group) s.group = group;
    else delete s.group;
    // Tỷ lệ % là mức đóng góp trong nhóm cũ, không mang sang nhóm mới.
    for (const x of inputs) delete c.shares?.[x.id]?.[s.id];
    inputs.forEach((x, i) => {
      const v = before[i];
      if (v !== null && gradeOf(c, x, s) === null) (c.grades[x.id] ??= {})[s.id] = v;
    });
  }
}

export function removeGroup(c: ClassRoom, id: string) {
  // Cả người đã huỷ lớp, để khi quay lại không còn trỏ vào nhóm đã xoá.
  moveTo(c, c.students.filter((s) => s.group === id).map((s) => s.id), null);
  c.groups = groupsOf(c).filter((g) => g.id !== id);
  for (const all of Object.values(c.groupGrades ?? {})) delete all[id];
}

export function addGroup(c: ClassRoom, name?: string): Group {
  const top = groupsOf(c).reduce((m, g) => Math.max(m, Number(plain(g.name).match(/^nhom (\d+)$/)?.[1] ?? 0)), 0);
  const g: Group = { id: newId(), name: name ?? `Nhóm ${top + 1}` };
  (c.groups ??= []).push(g);
  return g;
}

/** Chia ngẫu nhiên thành `count` nhóm mới, số người giữa các nhóm hơn kém nhau nhiều nhất một. */
export function divide(c: ClassRoom, ids: string[], count: number, random: () => number = Math.random) {
  const all = [...ids];
  for (let i = all.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [all[i], all[j]] = [all[j], all[i]];
  }
  const made = Array.from({ length: Math.min(count, all.length) }, () => addGroup(c).id);
  made.forEach((g, k) => moveTo(c, all.filter((_, i) => i % made.length === k), g));
}

/** Bật hoặc tắt chấm theo nhóm. Khi tắt, điểm nhóm được chép xuống từng người. */
export function setByGroup(c: ClassRoom, id: string, on: boolean) {
  const x = c.columns.flatMap(inputsOf).find((i) => i.id === id);
  if (!x) return;
  if (!on) {
    for (const s of c.students) {
      const v = gradeOf(c, x, s);
      if (v !== null) (c.grades[id] ??= {})[s.id] = v;
    }
    delete c.groupGrades?.[id];
    delete c.shares?.[id];
    delete x.byGroup;
  } else x.byGroup = true;
}

export function setGroupGrade(c: ClassRoom, id: string, group: string, v: number | null) {
  const g = ((c.groupGrades ??= {})[id] ??= {});
  if (v === null) delete g[group];
  else g[group] = v;
}

/** Những người trong nhóm (hoặc trong mọi nhóm) đang có điểm riêng, nên không theo điểm nhóm. */
export const ownGrades = (c: ClassRoom, id: string, group?: string) =>
  c.students.filter((s) => s.status === "active" && s.group && (!group || s.group === group) && c.grades[id]?.[s.id] !== undefined);

/** Bỏ điểm riêng để theo điểm nhóm. */
export const dropOwn = (c: ClassRoom, id: string, group?: string) => ownGrades(c, id, group).forEach((s) => delete c.grades[id][s.id]);

export const MAX_SHARE = 200;
/** Đặt được % khi người đó đang theo điểm nhóm, hoặc có điểm nhóm để thay cho điểm riêng. */
export const canShare = (c: ClassRoom, id: string, s: Student) =>
  !!s.group && (c.grades[id]?.[s.id] === undefined || c.groupGrades?.[id]?.[s.group] !== undefined);

/** Đặt % điểm nhóm cho một người, thay cho điểm riêng nếu có. Để trống là 100%. */
export function setShare(c: ClassRoom, id: string, sid: string, v: number | null) {
  const s = c.students.find((x) => x.id === sid);
  if (!s || !canShare(c, id, s)) return;
  delete c.grades[id]?.[sid];
  const all = ((c.shares ??= {})[id] ??= {});
  if (v === null || v === 100) delete all[sid];
  else all[sid] = v;
}

/** Điểm của một người. Để trống hoặc trùng điểm nhóm thì quay về theo nhóm, khác thì thành điểm riêng. */
export function setGrade(c: ClassRoom, x: Input, sid: string, v: number | null) {
  const g = (c.grades[x.id] ??= {});
  delete g[sid];
  const s = c.students.find((y) => y.id === sid);
  if (v !== null && !(x.byGroup && s && gradeOf(c, x, s) === v)) g[sid] = v;
}

export interface Pasted {
  /** `group` rỗng: dòng chỉ có email hoặc vai trò, giữ nguyên nhóm đang có. */
  rows: { id: string; group: string; topic: string; email?: string; leader?: boolean }[];
  /** Dòng không khớp sinh viên nào, hoặc không có tên nhóm. */
  skipped: string[];
  /** Nhóm có từ hai người được đánh dấu nhóm trưởng; lấy người đầu tiên. */
  twice: string[];
}

const LEADER = /^(nhom truong|truong nhom|leader)$/;
/** Ô đánh dấu nhóm trưởng: X, hoặc ghi chữ “Nhóm trưởng”. */
const isMark = (x: string) => /^(x|✓|✔|☑|★)$/i.test(x) || LEADER.test(plain(x));
/** Tìm sinh viên ở từng dòng dán từ Excel, theo mã hoặc họ tên. Email và vai trò nhóm trưởng được tách ra, ở cột nào cũng được. */
export function matchRows(c: ClassRoom, raw: string) {
  const skipped: string[] = [];
  const active = c.students.filter((s) => s.status === "active");
  const byId = new Map(active.map((s) => [s.id, s]));
  const byName = new Map<string, typeof active>();
  for (const s of active) {
    const k = plain(`${s.last} ${s.first}`);
    byName.set(k, [...(byName.get(k) ?? []), s]);
  }
  const found: { s: Student; before: string; after: string[]; email: string; leader: boolean }[] = [];
  raw.replace(/\r/g, "").split("\n").forEach((line, n) => {
    if (!line.trim()) return;
    // Dán từ nơi khác Excel thì các cột có thể cách nhau bằng dấu phẩy, chấm phẩy hoặc khoảng trắng trước email.
    const all = line.split(line.includes("\t") ? "\t" : /[,;]|\s+(?=\S+@)/).map((x) => x.trim());
    const email = all.map(findEmail).find(Boolean) ?? "";
    const cells = all.filter((x) => !findEmail(x));
    let at = cells.findIndex((x) => byId.has(x));
    let s = byId.get(cells[at]);
    if (!s) {
      at = cells.findIndex((x) => byName.get(plain(x))?.length === 1);
      s = byName.get(plain(cells[at] ?? ""))?.[0];
    }
    if (!s) {
      // Họ lót và tên nằm ở hai cột liền nhau.
      at = cells.findIndex((x, i) => i > 0 && byName.get(plain(`${cells[i - 1]} ${x}`))?.length === 1);
      s = at > 0 ? byName.get(plain(`${cells[at - 1]} ${cells[at]}`))?.[0] : undefined;
      if (s) cells.splice(--at, 1);
    }
    if (!s) return void ((n > 0 || email) && skipped.push(all.filter(Boolean).join(" ")));
    const own = new Set([s.last, s.first, `${s.last} ${s.first}`, s.dob, s.id].map(plain));
    // Xếp đúng cột như hướng dẫn (MSSV, nhóm, email, đề tài, nhóm trưởng): ô nào để trống thì hiểu là trống, không lấy cột sau lấp vào.
    const [, group = "", mail = "", topic = "", mark = ""] = all;
    const exact = (all.length === 4 || all.length === 5) && at === 0 && !findEmail(all[0]) && !findEmail(group) && !(group && own.has(plain(group))) && (!mail || !!findEmail(mail) || /^\S+\.\S+$/.test(mail));
    if (exact) return void found.push({ s, before: "", after: [group, topic], email: findEmail(mail) || mail, leader: isMark(mark) });
    const after = cells.slice(at + 1).filter((x) => x && !own.has(plain(x)));
    found.push({ s, before: at > 0 ? cells[0] : "", after: after.filter((x, i) => !(i ? isMark(x) : LEADER.test(plain(x)))), email, leader: after.some((x, i) => (i ? isMark(x) : LEADER.test(plain(x)))) });
  });
  return { found, skipped };
}

/** Đọc danh sách dán từ Excel: mỗi dòng có mã sinh viên (hoặc họ tên) rồi tới nhóm, và có thể thêm đề tài, email, vai trò. */
export function parsePasted(c: ClassRoom, raw: string): Pasted {
  const { found, skipped } = matchRows(c, raw);
  const out: Pasted = { rows: [], skipped, twice: [] };
  const led = new Set<string>();
  // Cột nhóm chỉ nằm trước mã sinh viên khi không dòng nào có gì ở sau; nếu không, cột đầu là số thứ tự.
  const numbers = found.map((x) => x.before);
  const counting = found.length > 1 && numbers.every((x) => /^\d+$/.test(x)) && new Set(numbers).size === found.length;
  const leading = !counting && !found.some((x) => x.after.length);
  let above = "";
  for (const { s, before, after, email, leader } of found) {
    // Ô trống là ô gộp của Excel, thuộc nhóm ở dòng trên.
    if (leading) above = before || above;
    const name = (leading ? above : after[0]) ?? "";
    if (!name && !email) out.skipped.push(`${s.last} ${s.first} (không có nhóm)`);
    else {
      const group = /^\d+$/.test(name) ? `Nhóm ${Number(name)}` : name;
      const first = leader && !!name && !led.has(plain(group));
      if (leader && name && !first && !out.twice.includes(group)) out.twice.push(group);
      if (first) led.add(plain(group));
      out.rows.push({ id: s.id, group, topic: after[1] ?? "", ...(email && { email }), ...(first && { leader: true }) });
    }
  }
  return out;
}

export function applyPasted(c: ClassRoom, p: Pasted) {
  for (const r of p.rows) {
    if (r.email) {
      const s = c.students.find((x) => x.id === r.id);
      if (s) s.email = r.email;
    }
    if (!r.group) continue;
    const g = groupsOf(c).find((x) => plain(x.name) === plain(r.group)) ?? addGroup(c, r.group);
    if (r.topic) g.topic = r.topic;
    moveTo(c, [r.id], g.id);
    if (r.leader) g.leader = r.id;
  }
}

/** Danh sách nhóm để gửi sinh viên. */
export function groupSheet(c: ClassRoom): Sheet {
  const rows: Cell[][] = [["Nhóm", "Đề tài", "STT", "Mã sinh viên", "Họ lót", "Tên", "Vai trò"]];
  const add = (name: string, topic: string, id: string | null, leader?: string) =>
    membersOf(c, id).forEach((s, i) => rows.push([name, topic, i + 1, s.id, s.last, s.first, s.id === leader ? "Nhóm trưởng" : ""]));
  for (const g of groupsOf(c)) add(g.name, g.topic ?? "", g.id, g.leader);
  add("Chưa có nhóm", "", null);
  return { name: "Nhóm", rows };
}
