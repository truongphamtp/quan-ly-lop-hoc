/**
 * Gộp dữ liệu một lớp giữa nhiều máy.
 *
 * Lớp được tách thành từng mục nhỏ ("mark/buổi/sinh viên", "session/id/room"...). Mỗi lần một máy đổi một mục,
 * mục đó mang dấu (máy d, số thứ tự n). `seen` cho biết một bản đã nhận tới số mấy của từng máy, nhờ vậy phân biệt được
 * "người kia đã thấy rồi mới sửa" (lấy bản sửa) với "hai người cùng sửa mà chưa thấy nhau" (trùng, để người dùng chọn).
 * Gộp theo thứ tự nào, bao nhiêu lần cũng ra cùng kết quả, nên mất mạng hay ghi đè file trên Drive đều tự lành ở lần sau.
 */
import { cleanTargets, defaultRules, makeColumn } from "./classroom";
import { sortSessions } from "./roster";
import type { Bonus, ClassRoom, Column, ExportRecord, Group, MailRecord, Mark, Session, Student } from "./types";

export interface Entry {
  /** null = đã xoá. */
  v: unknown;
  d: string;
  n: number;
  /** Lúc sửa, theo giờ của máy sửa. Chỉ dùng để chọn tạm khi hai người cùng sửa. */
  t: number;
}
export interface Doc {
  seen: Record<string, number>;
  items: Record<string, Entry>;
}
export interface Conflict {
  key: string;
  other: unknown;
  /** Máy đã nhập giá trị không được chọn, và giá trị đang giữ. */
  otherBy: string;
  keptBy: string;
}

export const emptyDoc = (): Doc => ({ seen: {}, items: {} });

const enc = encodeURIComponent;
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const LISTS = [["student", "students"], ["session", "sessions"], ["column", "columns"], ["bonus", "bonuses"], ["group", "groups"]] as const;
/** Mục chỉ phục vụ việc đồng bộ, không thuộc dữ liệu lớp. */
const META = /^(conflict|device)\//;
/** Các loại mục bản này hiểu. Loại khác do bản mới hơn ghi thì để nguyên, không coi là đã xoá. */
const KNOWN = /^(info|rules|logbook|student|session|column|bonus|group|order|mark|grade|ggrade|share|export|subject|mail)\//;
/** Mục mà hai bên khác nhau thì chọn tự động, không cần hỏi. */
const QUIET = /^(conflict|device|order|export|mail|info\/createdAt|subject\/syllabus|student\/[^/]+\/group)(\/|$)/;

export function flatten(c: ClassRoom): Map<string, unknown> {
  const m = new Map<string, unknown>();
  const put = (path: string[], v: unknown) => void (v !== undefined && v !== null && m.set(path.map(enc).join("/"), v));
  const fields = (path: string[], o: object | undefined) => Object.entries(o ?? {}).forEach(([k, v]) => put([...path, k], v));
  fields(["info"], { name: c.name, code: c.code, term: c.term, createdAt: c.createdAt, kind: c.kind, teachers: c.teachers });
  // Để riêng khỏi “info”: bản cũ không hiểu loại mục này nên giữ nguyên, không xoá mất.
  put(["subject", "credits"], c.credits);
  put(["subject", "syllabus"], c.syllabus);
  fields(["rules"], c.rules);
  fields(["logbook"], c.logbook);
  for (const [name, list] of LISTS) for (const x of c[list] ?? []) fields([name, x.id], x);
  put(["order", "student"], c.students.map((s) => s.id));
  put(["order", "column"], c.columns.map((s) => s.id));
  if (c.groups?.length) put(["order", "group"], c.groups.map((s) => s.id));
  for (const [s, marks] of Object.entries(c.marks)) fields(["mark", s], marks);
  for (const [s, grades] of Object.entries(c.grades)) fields(["grade", s], grades);
  for (const [s, grades] of Object.entries(c.groupGrades ?? {})) fields(["ggrade", s], grades);
  for (const [s, shares] of Object.entries(c.shares ?? {})) fields(["share", s], shares);
  for (const x of c.mails ?? []) put(["mail", x.id], x);
  for (const x of c.exports) put(["export", `${x.at}|${x.columnName}`], x);
  return m;
}

/** Dựng lại lớp. `local` là phần chỉ có ý nghĩa trên máy này. */
export function unflatten(doc: Doc, local: { id: string; archived: boolean }): ClassRoom {
  const tree = new Map<string, Map<string, Record<string, unknown>>>();
  const flat: Record<string, Record<string, unknown>> = {};
  for (const key of Object.keys(doc.items).sort()) {
    const e = doc.items[key];
    if (e.v === null || META.test(key)) continue;
    const [kind, a, b] = key.split("/").map(decodeURIComponent);
    if (b === undefined) (flat[kind] ??= {})[a] = e.v;
    else {
      if (!tree.has(kind)) tree.set(kind, new Map());
      const group = tree.get(kind)!;
      if (!group.has(a)) group.set(a, {});
      group.get(a)![b] = e.v;
    }
  }
  const list = <T extends { id: string }>(kind: string, base: Partial<T>): T[] => {
    const order = new Map(((flat.order?.[kind] as string[]) ?? []).map((id, i) => [id, i]));
    return [...(tree.get(kind)?.values() ?? [])]
      .filter((x) => typeof x.id === "string")
      .map((x) => ({ ...base, ...x }) as unknown as T)
      .sort((x, y) => (order.get(x.id) ?? 1e9) - (order.get(y.id) ?? 1e9) || (x.id < y.id ? -1 : 1));
  };
  const table = <T>(kind: string) => Object.fromEntries(tree.get(kind) ?? []) as Record<string, Record<string, T>>;
  const info = (k: string) => String(flat.info?.[k] ?? "");
  const { id: _, ...column } = makeColumn("", 0);
  const c: ClassRoom = {
    version: 2,
    id: local.id,
    archived: local.archived,
    name: info("name"),
    code: info("code"),
    term: info("term"),
    createdAt: info("createdAt"),
    students: list<Student>("student", { last: "", first: "", dob: "", status: "active" }),
    sessions: list<Session>("session", { date: "", time: "", taken: false }),
    marks: table<Mark>("mark"),
    bonuses: list<Bonus>("bonus", { sessionId: null, points: 0, reason: "" }),
    columns: list<Column>("column", column),
    grades: table<number>("grade"),
    rules: { ...defaultRules(), ...flat.rules },
    exports: (Object.values(flat.export ?? {}) as ExportRecord[]).sort((a, b) => (a.at < b.at ? -1 : 1)),
  };
  if (tree.has("group")) c.groups = list<Group>("group", { name: "" });
  if (tree.has("ggrade")) c.groupGrades = table<number>("ggrade");
  if (tree.has("share")) c.shares = table<number>("share");
  if (flat.info?.kind) c.kind = info("kind");
  if (typeof flat.subject?.credits === "number") c.credits = flat.subject.credits;
  if (flat.subject?.syllabus) c.syllabus = flat.subject.syllabus as ClassRoom["syllabus"];
  if (flat.mail) c.mails = (Object.values(flat.mail) as MailRecord[]).sort((a, b) => (a.at < b.at ? -1 : 1));
  if (flat.info?.teachers) c.teachers = flat.info.teachers as ClassRoom["teachers"];
  if (flat.logbook) c.logbook = { subject: "", subjectCode: "", classCode: "", ...flat.logbook };
  sortSessions(c);
  cleanTargets(c);
  return c;
}

const last = (doc: Doc, device: string) => doc.seen[device] ?? 0;

/** Ghi nhận mọi thay đổi của lớp trên máy này kể từ lần trước. Trả về đúng `doc` cũ nếu không có gì đổi. */
export function record(doc: Doc, c: ClassRoom, device: string, now: number): Doc {
  const flat = flatten(c);
  const changes: [string, unknown][] = [];
  for (const [key, v] of flat) if (!doc.items[key] || !same(doc.items[key].v, v)) changes.push([key, v]);
  for (const key of Object.keys(doc.items)) if (doc.items[key].v !== null && KNOWN.test(key) && !flat.has(key)) changes.push([key, null]);
  return stamp(doc, changes, device, now);
}

function stamp(doc: Doc, changes: [string, unknown][], device: string, now: number): Doc {
  if (!changes.length) return doc;
  let n = last(doc, device);
  const items = { ...doc.items };
  for (const [key, v] of changes) items[key] = { v, d: device, n: ++n, t: now };
  return { items, seen: { ...doc.seen, [device]: n } };
}

export const setDeviceName = (doc: Doc, device: string, name: string, now: number) =>
  doc.items[`device/${device}`]?.v === name ? doc : stamp(doc, [[`device/${device}`, name]], device, now);

/** Thứ tự cố định để mọi máy chọn tạm cùng một giá trị. */
const newer = (a: Entry, b: Entry) => (a.t - b.t || (a.d < b.d ? -1 : a.d > b.d ? 1 : a.n - b.n)) >= 0;

export function merge(mine: Doc, theirs: Doc, device: string, now: number): Doc {
  const items: Record<string, Entry> = {};
  const clashes: Conflict[] = [];
  const knows = (doc: Doc, e: Entry) => last(doc, e.d) >= e.n;
  for (const key of new Set([...Object.keys(mine.items), ...Object.keys(theirs.items)])) {
    const a = mine.items[key];
    const b = theirs.items[key];
    if (!a || !b) {
      items[key] = a ?? b;
      continue;
    }
    if (same(a.v, b.v)) {
      items[key] = newer(a, b) ? a : b;
      continue;
    }
    const sameMark = a.d === b.d && a.n === b.n;
    const mineLater = !sameMark && knows(mine, b);
    const theirsLater = !sameMark && knows(theirs, a);
    const keepMine = mineLater === theirsLater ? newer(a, b) : mineLater;
    items[key] = keepMine ? a : b;
    if (!mineLater && !theirsLater && !QUIET.test(key)) {
      const [kept, other] = keepMine ? [a, b] : [b, a];
      clashes.push({ key, other: other.v, otherBy: other.d, keptBy: kept.d });
    }
  }
  const seen = { ...theirs.seen };
  for (const [d, n] of Object.entries(mine.seen)) seen[d] = Math.max(seen[d] ?? 0, n);
  let doc: Doc = { seen, items };

  // Một người xoá buổi (hoặc cột...) trong khi người kia đang nhập vào đó: giữ lại, vì mất dữ liệu tệ hơn thừa một buổi.
  const revived = new Set<string>();
  for (const [name] of LISTS) {
    for (const key of Object.keys(items)) {
      const [kind, id, field] = key.split("/");
      if (kind !== name || field !== "id" || items[key].v !== null) continue;
      for (const [alive, dead] of [[mine, theirs], [theirs, mine]]) {
        if (!alive.items[key] || alive.items[key].v === null || dead.items[key]?.v !== null) continue;
        const parts = kind === "column" ? ((alive.items[`column/${id}/parts`]?.v as { id: string }[]) ?? []).flatMap((p) => [`grade/${enc(p.id)}/`, `ggrade/${enc(p.id)}/`, `share/${enc(p.id)}/`]) : [];
        const own = [`${kind}/${id}/`, ...(kind === "session" ? [`mark/${id}/`] : kind === "column" ? [`grade/${id}/`, `ggrade/${id}/`, `share/${id}/`, ...parts] : [])];
        const group = Object.keys(alive.items).filter((k) => alive.items[k].v !== null && own.some((p) => k.startsWith(p)));
        if (!group.some((k) => !knows(dead, alive.items[k]))) continue;
        doc = stamp(doc, group.map((k) => [k, alive.items[k].v]), device, now);
        own.forEach((p) => revived.add(p));
      }
    }
  }

  // Ghi chỗ trùng vào dữ liệu chung để cả hai người đều thấy, dù máy nào phát hiện trước.
  const notes = clashes
    .filter((x) => ![...revived].some((p) => x.key.startsWith(p)))
    .map(({ key, ...x }): [string, unknown] => [`conflict/${enc(key)}`, x]);
  return stamp(doc, notes, device, now);
}

export const sameDoc = (a: Doc, b: Doc) => {
  const x = Object.keys(a.items);
  return (
    x.length === Object.keys(b.items).length &&
    x.every((k) => b.items[k] && a.items[k].d === b.items[k].d && a.items[k].n === b.items[k].n) &&
    Object.keys(a.seen).every((d) => last(b, d) >= a.seen[d])
  );
};

export const conflicts = (doc: Doc): Conflict[] =>
  Object.entries(doc.items)
    .filter(([k, e]) => k.startsWith("conflict/") && e.v !== null)
    .map(([k, e]) => ({ key: decodeURIComponent(k.slice(9)), ...(e.v as Omit<Conflict, "key">) }));

/** Người dùng đã chọn: giữ giá trị đang có, hoặc lấy giá trị của người kia. */
export const resolve = (doc: Doc, x: Conflict, takeOther: boolean, device: string, now: number) =>
  stamp(doc, [[`conflict/${enc(x.key)}`, null], [x.key, takeOther ? x.other : (doc.items[x.key]?.v ?? null)]], device, now);

const MARKS: Record<string, string> = { absent: "Vắng", excused: "Có phép", late: "Muộn" };
const FIELDS: Record<string, string> = {
  taken: "đã điểm danh", campus: "địa điểm", room: "phòng", auto: "địa điểm tự điền", content: "nội dung bài giảng", note: "ghi chú", hours: "thứ tự giờ",
  date: "ngày", time: "giờ", name: "tên", weight: "tỷ trọng", max: "điểm tối đa", parts: "các bài", lock: "điểm đã chốt",
  last: "họ lót", first: "tên", dob: "ngày sinh", status: "trạng thái", withdrawn: "ngày huỷ lớp", joined: "ngày vào lớp", term: "học kỳ", kind: "loại hình", teachers: "số người dạy", code: "mã lớp",
  points: "số điểm", reason: "lý do", subject: "tên môn học", subjectCode: "mã môn học", classCode: "lớp", group: "nhóm", email: "email", topic: "đề tài", leader: "nhóm trưởng", byGroup: "chấm theo nhóm",
  base: "điểm chuyên cần ban đầu", absent: "mức trừ khi vắng", excused: "mức trừ khi có phép", freeAbsences: "số lần nghỉ được miễn",
  latePerAbsence: "số lần muộn bằng 1 vắng", lateRemainder: "lần muộn còn lẻ", warnAt: "mức cảnh báo", bonusTargets: "cột nhận điểm cộng", decimals: "làm tròn điểm",
};

/** Mô tả một mục bằng lời để người dùng biết đang chọn cái gì. */
export function describe(c: ClassRoom, key: string): string {
  const [kind, a, b] = key.split("/").map(decodeURIComponent);
  const session = (id: string) => `Buổi ${c.sessions.findIndex((s) => s.id === id) + 1 || "đã xoá"}`;
  const student = (id: string) => {
    const s = c.students.find((x) => x.id === id);
    return s ? `${s.last} ${s.first}` : id;
  };
  const input = (id: string) => c.columns.find((x) => x.id === id)?.name ?? c.columns.flatMap((x) => x.parts).find((p) => p.id === id)?.name ?? "Cột đã xoá";
  const field = FIELDS[b ?? a] ?? b ?? a;
  if (kind === "mark") return `${session(a)}, ${student(b)}`;
  if (kind === "grade") return `${input(a)}, ${student(b)}`;
  if (kind === "share") return `${input(a)}, % điểm nhóm của ${student(b)}`;
  const group = (id: string) => c.groups?.find((g) => g.id === id)?.name || "Nhóm đã xoá";
  if (kind === "ggrade") return `${input(a)}, ${group(b)}`;
  if (kind === "group") return `${group(a)}, ${field}`;
  if (kind === "session") return `${session(a)}, ${field}`;
  if (kind === "student") return `${student(a)}, ${field}`;
  if (kind === "column") return `Cột ${c.columns.find((x) => x.id === a)?.name ?? "đã xoá"}, ${field}`;
  if (kind === "bonus") return `Điểm cộng của ${student(c.bonuses.find((x) => x.id === a)?.studentId ?? "")}, ${field}`;
  return kind === "rules" ? `Quy định: ${field}` : kind === "logbook" ? `Sổ đầu bài: ${field}` : `Lớp: ${field}`;
}

export function show(key: string, v: unknown, c?: ClassRoom): string {
  if (key.startsWith("share/")) return `${String(v ?? 100).replace(".", ",")}%`;
  if (v === null || v === "") return key.startsWith("mark/") ? "Có mặt" : "(trống)";
  if (key.startsWith("mark/")) return MARKS[String(v)] ?? String(v);
  if (key.startsWith("group/") && key.endsWith("/leader")) return c ? describe(c, `student/${enc(String(v))}/`).split(",")[0] : String(v);
  if (typeof v === "boolean") return v ? "Có" : "Không";
  if (typeof v === "number") return String(v).replace(".", ",");
  if (Array.isArray(v)) return v.every((x) => typeof x !== "object") ? v.join(", ") : `${v.length} mục`;
  if (typeof v === "object") return "Dữ liệu đã chốt khi xuất";
  return v === "active" ? "Đang học" : v === "withdrawn" ? "Đã huỷ lớp" : String(v);
}

const FORMAT = "quan-ly-lop-hoc-dong-bo";
export const encodeDoc = (classId: string, doc: Doc) =>
  JSON.stringify({ format: FORMAT, formatVersion: Object.keys(doc.items).some((k) => k.startsWith("share/")) ? 3 : 2, classId, seen: doc.seen, items: Object.fromEntries(Object.entries(doc.items).map(([k, e]) => [k, [e.v, e.d, e.n, e.t]])) });

/** Ném lỗi khi file không đọc được, để không bao giờ ghi đè lên một file mình không hiểu. */
export function decodeDoc(text: string): { classId: string; doc: Doc } {
  let x: { format?: string; formatVersion?: number; classId?: string; seen?: Doc["seen"]; items?: Record<string, [unknown, string, number, number]> };
  try {
    x = JSON.parse(text);
  } catch {
    throw new Error("File trên Google Drive bị hỏng. Có thể khôi phục phiên bản cũ của file trong Google Drive.");
  }
  if (x?.format !== FORMAT || !x.classId || !x.items || !x.seen) throw new Error("File trên Google Drive không phải dữ liệu lớp của ứng dụng.");
  // 2: thêm nhóm. Bản cũ không hiểu nhóm sẽ xoá mất nên phải chặn nó.
  // 3: có người hưởng khác 100% điểm nhóm. Bản cũ bỏ qua % nên sẽ tính sai điểm.
  if (![1, 2, 3].includes(x.formatVersion ?? 0)) throw new Error("Lớp này được lưu bằng bản ứng dụng mới hơn. Hãy cập nhật ứng dụng.");
  return { classId: x.classId, doc: { seen: x.seen, items: Object.fromEntries(Object.entries(x.items).map(([k, [v, d, n, t]]) => [k, { v, d, n, t }])) } };
}
