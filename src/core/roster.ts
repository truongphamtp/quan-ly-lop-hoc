import type { Cell, ClassRoom, Session, Sheet, Student } from "./types";
import { baseName, newId, plain, tidyTime, today } from "./util";

export interface RosterRow {
  id: string;
  last: string;
  first: string;
  dob: string;
}
export interface Roster {
  code: string;
  students: RosterRow[];
  sessions: { date: string; time: string }[];
  problems: string[];
}

export const text = (c: Cell | undefined) => (c == null ? "" : String(c).normalize("NFC").trim());

const HEADERS = {
  id: ["ma sinh vien", "student id", "mssv", "ma sv", "ma so sinh vien"],
  last: ["ho lot", "last name", "ho dem", "ho va ten dem", "ho"],
  first: ["ten", "first name"],
  full: ["ho va ten", "ho ten", "full name"],
  dob: ["ngay sinh", "birth date"],
  max: ["max grade"],
  weight: ["grade percent"],
  grade: ["grade"],
};
type Key = keyof typeof HEADERS;

/** Tìm hàng tiêu đề và vị trí các cột theo tên tiếng Việt hoặc tiếng Anh. */
export function findHeader(rows: Cell[][]) {
  for (let r = 0; r < Math.min(rows.length, 30); r++) {
    const names = rows[r].map((c) => plain(text(c).replace("% Grade", "grade percent")));
    const col = {} as Partial<Record<Key, number>>;
    for (const k of Object.keys(HEADERS) as Key[]) {
      const i = names.findIndex((n) => HEADERS[k].includes(n));
      if (i >= 0) col[k] = i;
    }
    if (col.id !== undefined) return { row: r, col };
  }
  return null;
}

function parseSession(header: string) {
  const m = header.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (!m) return null;
  const time = header.match(/\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}/)?.[0] ?? "";
  return { date: `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`, time: time && tidyTime(time) };
}

export function parseRoster(sheet: Sheet, fileName: string): Roster {
  const h = findHeader(sheet.rows);
  if (!h) throw new Error("Không tìm thấy cột “Mã Sinh viên” trong file.");
  const { col } = h;
  if (col.first === undefined && col.full === undefined) throw new Error("Không tìm thấy cột họ tên trong file.");

  const problems: string[] = [];
  const seen = new Set<string>();
  const students: RosterRow[] = [];
  for (const row of sheet.rows.slice(h.row + 1)) {
    const at = (k: Key) => (col[k] === undefined ? "" : text(row[col[k]!]));
    const id = at("id");
    if (!/\d/.test(id)) continue; // hàng trống hoặc hàng ghi chú cuối file
    if (seen.has(id)) {
      problems.push(`Mã ${id} xuất hiện nhiều lần, chỉ lấy lần đầu.`);
      continue;
    }
    seen.add(id);
    let last = at("last");
    let first = at("first");
    if (!first && col.full !== undefined) {
      const words = at("full").split(/\s+/);
      first = words.pop() ?? "";
      last = words.join(" ");
    }
    students.push({ id, last, first, dob: at("dob") });
  }
  if (!students.length) throw new Error("File không có sinh viên nào.");
  const sessions = sheet.rows[h.row].map((c) => parseSession(text(c))).filter((s) => s !== null);
  return { code: codeFromName(fileName), students, sessions, problems };
}

/** "DiemDanh_IB404F.xls" hoặc "CLASS_IB404F-Chuyen_can.xls" → "IB404F". */
export function codeFromName(file: string) {
  // Mã môn có thể có gạch nối: CMU-CS252A.
  const m = baseName(file).match(/^(?:DiemDanh|CLASS)[_ ]((?:[A-Za-z]+-)+[A-Za-z]*\d[^-]*|[^-]+)/i);
  return m ? m[1].trim() : "";
}

const sKey = (s: { date: string; time: string }) => `${s.date} ${s.time}`;

export interface RosterDiff {
  added: RosterRow[];
  removed: Student[];
  restored: Student[];
  changed: { before: Student; after: RosterRow }[];
  newSessions: { date: string; time: string }[];
  /** Buổi cùng ngày nhưng khác giờ: đổi giờ của buổi đang có, giữ nguyên dữ liệu. */
  retimed: { session: Session; time: string }[];
  /** Buổi không còn trong file và chưa có dữ liệu nào, xoá được an toàn. */
  goneSessions: Session[];
  /** Buổi không còn trong file nhưng đã có dữ liệu, luôn được giữ. */
  keptSessions: Session[];
  /** Tỷ lệ sinh viên đang học có trong file mới; thấp nghĩa là có thể chọn nhầm file. */
  overlap: number;
}

export function diffRoster(c: ClassRoom, r: Roster): RosterDiff {
  const incoming = new Map(r.students.map((s) => [s.id, s]));
  const current = new Map(c.students.map((s) => [s.id, s]));
  const active = c.students.filter((s) => s.status === "active");
  const removed = active.filter((s) => !incoming.has(s.id));
  const have = new Set(c.sessions.map(sKey));
  const want = new Set(r.sessions.map(sKey));
  // File không có cột buổi học nào thì không coi là lịch đã bị xoá.
  let gone = r.sessions.length ? c.sessions.filter((s) => !want.has(sKey(s))) : [];
  // Buổi thêm tay thiếu giờ, hoặc trường đổi giờ trong ngày: vẫn là buổi đó, không tạo buổi thứ hai.
  const retimed: RosterDiff["retimed"] = [];
  const fresh = r.sessions.filter((s, i) => !have.has(sKey(s)) && r.sessions.findIndex((x) => sKey(x) === sKey(s)) === i);
  const newSessions = fresh.filter((s) => {
    const session = gone.find((x) => x.date === s.date);
    if (!session) return true;
    gone = gone.filter((x) => x !== session);
    // File không ghi giờ thì giữ giờ đang có.
    if (s.time) retimed.push({ session, time: s.time });
    return false;
  });
  const hasData = (s: Session) =>
    s.taken || ((!!s.campus || !!s.room) && s.auto !== `${s.campus ?? ""}|${s.room ?? ""}`) || !!(s.content || s.note || s.hours) || Object.keys(c.marks[s.id] ?? {}).length > 0 || c.bonuses.some((b) => b.sessionId === s.id);
  return {
    added: r.students.filter((s) => !current.has(s.id)),
    removed,
    restored: c.students.filter((s) => s.status === "withdrawn" && incoming.has(s.id)),
    changed: c.students.flatMap((before) => {
      const after = incoming.get(before.id);
      return after && (after.last !== before.last || after.first !== before.first || (after.dob && after.dob !== before.dob))
        ? [{ before, after }]
        : [];
    }),
    newSessions,
    retimed,
    goneSessions: gone.filter((s) => !hasData(s)),
    keptSessions: gone.filter(hasData),
    overlap: active.length ? 1 - removed.length / active.length : 1,
  };
}

export function setStatus(s: Student, status: Student["status"]) {
  s.status = status;
  if (status === "withdrawn") s.withdrawn = today();
  else delete s.withdrawn;
}

export interface ApplyOptions {
  removeMissing: boolean;
  /** Xoá các buổi không còn trong file và chưa có dữ liệu. Buổi mới và giờ mới luôn được cập nhật. */
  removeSessions: boolean;
  joined: string;
}

/** Áp dụng file mới lên bản nháp của lớp. Điểm danh và điểm đã nhập không bị đụng tới. */
export function applyRoster(c: ClassRoom, r: Roster, o: ApplyOptions) {
  const d = diffRoster(c, r);
  const byId = new Map(c.students.map((s) => [s.id, s]));
  if (o.removeMissing) for (const s of d.removed) setStatus(byId.get(s.id)!, "withdrawn");
  for (const s of d.restored) setStatus(byId.get(s.id)!, "active");
  for (const { after } of d.changed) {
    const s = byId.get(after.id)!;
    s.last = after.last;
    s.first = after.first;
    if (after.dob) s.dob = after.dob;
  }
  for (const s of d.added) c.students.push({ ...s, status: "active", joined: o.joined });
  // Theo thứ tự trong file mới; người không có trong file xếp cuối.
  const order = new Map(r.students.map((s, i) => [s.id, i]));
  c.students.sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity) || 0);

  if (o.removeSessions) {
    const gone = new Set(d.goneSessions.map((s) => s.id));
    c.sessions = c.sessions.filter((s) => !gone.has(s.id));
  }
  for (const { session, time } of d.retimed) c.sessions.find((s) => s.id === session.id)!.time = time;
  c.sessions.push(...d.newSessions.map((s) => scheduledSession(s, c.sessions)));
  sortSessions(c);
}

/** Buổi lấy từ lịch có mã cố định theo ngày giờ: hai người cùng cập nhật một file thì không sinh ra hai buổi giống nhau. */
export const scheduledSession = (s: { date: string; time: string }, used: Session[]): Session => {
  const id = `s-${sKey(s).replace(/[^0-9]+/g, "-")}`;
  const x = makeSession(s.date, s.time);
  return used.some((u) => u.id === id) ? x : { ...x, id };
};

export const makeSession = (date: string, time = ""): Session => ({
  id: newId(),
  date,
  time,
  taken: false,
});

export const sortSessions = (c: ClassRoom) =>
  c.sessions.sort((a, b) => (sKey(a) < sKey(b) ? -1 : sKey(a) > sKey(b) ? 1 : 0));
