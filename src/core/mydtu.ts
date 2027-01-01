/** Phần lấy dữ liệu từ MyDTU không đụng tới cửa sổ hay giao diện: hiểu chữ trên trang và ghi vào lớp. */
import type { ClassRoom, Column, Session } from "./types";
import type { Roster } from "./roster";
import { applyRoster, diffRoster } from "./roster";
import { sameName } from "./syllabus";
import { fillTemplate, guessColumn, type Fill, type Template } from "./export";
import { splitCode } from "./subjects";
import { termKey } from "./term";
import { plain, tidyTime } from "./util";

export interface Place {
  campus: string;
  room: string;
}

/** Tên cơ sở trên MyDTU → ký hiệu ghi trong sổ đầu bài. */
const CAMPUS: [RegExp, string][] = [
  [/^online/, "Online"],
  [/hoa khanh/, "HKN"],
  [/nguyen van linh/, "NVL"],
  [/phan thanh/, "PT"],
  [/phan van tri/, "PVT"],
  [/quang trung/, "QT"],
];

/** "P. 504, Hòa Khánh Nam - Tòa Nhà E" → phòng "504 E", địa điểm "HKN". Nơi lạ thì giữ nguyên tên. */
export function readPlace(text: string): Place | null {
  const t = text.normalize("NFC").trim();
  const i = t.indexOf(",");
  const where = (i < 0 ? t : t.slice(i + 1)).trim();
  let room = i < 0 ? "" : t.slice(0, i).replace(/^P\.?\s*/i, "").trim();
  const p = plain(where);
  if (!p) return null;
  const campus = CAMPUS.find(([re]) => re.test(p))?.[1] ?? (i < 0 ? "" : where);
  if (!campus) return null;
  if (campus === "Online") room = room.replace(/^online\s*/i, "");
  // Các toà của Hoà Khánh Nam có thể trùng số phòng.
  const hall = campus === "HKN" && p.match(/toa nha ([a-z])\b/)?.[1].toUpperCase();
  return { campus, room: hall && room && !/[a-z]$/i.test(room) ? `${room} ${hall}` : room };
}

/** Một buổi trên trang Lịch dạy. */
export interface CalendarItem {
  id: string;
  subject: string;
  /** yyyy-mm-dd */
  date: string;
  /** HH:mm-HH:mm */
  time: string;
}

export const compact = (code: string) => plain(code).replace(/ /g, "").toUpperCase();

/** "MGT 396 N | Tranh Tài Giải Pháp PBL | P. 407, 209 Phan Thanh | 17:45-21:00" */
export function readItem(x: CalendarItem) {
  const parts = x.subject.split("|").map((s) => s.trim());
  const time = parts[parts.length - 1]?.match(/^\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}$/) ? tidyTime(parts.pop()!) : x.time;
  return {
    code: compact(parts[0] ?? ""),
    classId: x.id.match(/^(\d+)_/)?.[1] ?? "",
    date: x.date,
    time,
    place: parts.length >= 3 ? readPlace(parts[parts.length - 1]) : null,
  };
}

/** Một buổi trong ô "Chọn Ngày dạy": "31/12/2026 (13:00-15:00)" kèm mã phòng. */
export interface DateOption {
  text: string;
  facility: string;
}
export function readDate(x: DateOption) {
  const m = x.text.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})\s*\(\s*(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})\s*\)/);
  const two = (s: string) => s.padStart(2, "0");
  return m ? { date: `${m[3]}-${two(m[2])}-${two(m[1])}`, time: tidyTime(`${m[4]}-${m[5]}`), facility: /^[1-9]\d*$/.test(x.facility) ? x.facility : "" } : null;
}

export interface Fetched {
  code: string;
  name: string;
  roster: Roster;
  /** Mã phòng của từng buổi, để suy ra các buổi cùng phòng mà không phải xem hết các tuần. */
  dates: NonNullable<ReturnType<typeof readDate>>[];
}

const key = (s: { date: string; time: string }) => `${s.date} ${s.time}`;
/** null: đã xem Lịch dạy mà không thấy phòng của buổi đó. */
export type Places = Map<string, Place | null>;

interface Slot {
  date: string;
  time: string;
}
const minutes = (t: string) => t.split("-").map((x) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3, 5)));
/** Cùng ngày và giờ giao nhau: hai trang có thể ghi lệch nhau vài phút. Thiếu giờ thì chỉ xét ngày. */
const meets = (a: Slot, b: Slot) => {
  if (a.date !== b.date) return false;
  if (!a.time || !b.time) return true;
  const [[a1, a2], [b1, b2]] = [minutes(a.time), minutes(b.time)];
  return a1 < b2 && b1 < a2;
};

/**
 * Gom phòng đọc được từ Lịch dạy. Phòng của buổi nào lấy từ chính buổi đó trên lịch;
 * mã phòng chỉ dùng cho tuần không đọc được, vì suy ra từ buổi khác có thể sai.
 */
export class PlaceBook {
  private seen = new Map<string, (Slot & { place: Place | null })[]>();
  private guessed = new Map<string, Place>();
  private rooms = new Map<string, Place>();
  private weeks: [string, string][] = [];
  constructor(private list: Fetched[]) {}

  /** `week`: lịch của tuần này đã đọc đủ. */
  learn(items: CalendarItem[], week?: [string, string]) {
    if (week) this.weeks.push(week);
    for (const x of items.map(readItem)) {
      const mine = this.seen.get(x.code) ?? [];
      if (!mine.some((y) => key(y) === key(x) && place(y.place) === place(x.place))) this.seen.set(x.code, [...mine, x]);
      const d = this.list.find((f) => compact(f.code) === x.code)?.dates.find((y) => key(y) === key(x));
      if (d?.facility && x.place) this.rooms.set(d.facility, x.place);
    }
  }
  /**
   * Dự phòng khi chỉ đọc được chữ trên lịch, không có ngày: buổi của lớp trong tuần đó, đúng giờ đó.
   * Cùng tuần cùng giờ mà lịch ghi hai phòng khác nhau thì không đoán.
   */
  learnTitles(titles: string[], from: string, to: string) {
    const seen = titles.map((subject) => readItem({ id: "", subject, date: "", time: "" }));
    for (const f of this.list)
      for (const d of slots(f).filter((x) => x.date >= from && x.date <= to)) {
        const places = seen.filter((x) => x.place && x.code === compact(f.code) && x.time === d.time).map((x) => x.place!);
        if (places.length && places.every((p) => tag(p) === tag(places[0]))) this.guessed.set(`${compact(f.code)} ${key(d)}`, places[0]);
      }
  }
  private read = (date: string) => this.weeks.some(([a, b]) => date >= a && date <= b);
  private on(f: Fetched, s: Slot) {
    const near = (this.seen.get(compact(f.code)) ?? []).filter((x) => meets(x, s));
    const exact = near.filter((x) => key(x) === key(s));
    return exact.length ? exact : near;
  }
  of(f: Fetched, s: Slot): Place | undefined {
    const found = this.on(f, s).flatMap((x) => x.place ?? []);
    if (found.length) return found.every((p) => tag(p) === tag(found[0])) ? found[0] : undefined;
    if (this.read(s.date)) return undefined;
    const d = f.dates.find((x) => key(x) === key(s));
    return this.guessed.get(`${compact(f.code)} ${key(s)}`) ?? (d?.facility ? this.rooms.get(d.facility) : undefined);
  }
  /** Ngày của các buổi nằm trong tuần chưa đọc. */
  missing(): string[] {
    return this.list.flatMap((f) => slots(f).map((d) => d.date)).filter((d) => !this.read(d)).sort();
  }
  places(f: Fetched): Places {
    return new Map(f.roster.sessions.flatMap((s): [string, Place | null][] => {
      const p = this.of(f, s);
      if (p) return [[key(s), p]];
      return this.read(s.date) && this.seen.has(compact(f.code)) ? [[key(s), null]] : [];
    }));
  }
  /** Chỗ Lịch dạy khác với lịch trong danh sách lớp. Không tự chọn bên nào đúng: lớp có thể do hai người dạy. */
  differences(f: Fetched): string[] {
    const mine = f.roster.sessions;
    const dates = (l: Slot[]) => {
      const t = [...l].sort((a, b) => (key(a) < key(b) ? -1 : 1)).map((s) => `${s.date.slice(8)}/${s.date.slice(5, 7)} ${s.time}`.trim());
      return t.slice(0, 6).join(", ") + (t.length > 6 ? ` và ${t.length - 6} buổi nữa` : "");
    };
    const say = (l: Slot[], text: string) => (l.length ? [`${l.length} buổi ${text}: ${dates(l)}`] : []);
    const seen = this.seen.get(compact(f.code)) ?? [];
    const shown = mine.filter((s) => this.on(f, s).length);
    return [
      ...say(seen.filter((x, i) => !mine.some((s) => meets(s, x)) && seen.findIndex((y) => key(y) === key(x)) === i), "có trên Lịch dạy nhưng không có trong danh sách lớp"),
      ...say(mine.filter((s) => this.read(s.date) && !shown.includes(s)), "có trong danh sách lớp nhưng không có trên Lịch dạy"),
      ...say(shown.filter((s) => !this.on(f, s).some((x) => !s.time || x.time === s.time)), "lệch giờ so với Lịch dạy"),
      ...say(shown.filter((s) => !this.of(f, s)), "chưa rõ phòng trên Lịch dạy"),
      ...say(shown.filter((s) => this.of(f, s)?.room === ""), "Lịch dạy không ghi số phòng"),
    ];
  }
}
/** Mọi buổi của lớp: ô chọn ngày trên trang có thể không tải được, khi đó vẫn còn lịch trong file. */
const slots = (f: Fetched): Slot[] => [...f.dates, ...f.roster.sessions];
const place = (p: Place | null) => (p ? tag(p) : "");

export const tag = (p: Place) => `${p.campus}|${p.room}`;
/** Địa điểm do ứng dụng điền và người dùng chưa sửa. */
export const isAutoPlace = (s: Session) => !!s.auto && s.auto === tag({ campus: s.campus ?? "", room: s.room ?? "" });

const has = (s: Session) => !!(s.campus || s.room);
const show = (p: { campus?: string; room?: string }) => [p.room, p.campus].filter(Boolean).join(" ");
/**
 * Mới chọn địa điểm mà chưa ghi phòng thì để MyDTU điền tiếp: cùng địa điểm thì thêm số phòng,
 * khác địa điểm thì chỉ thay khi buổi chưa diễn ra. Còn lại là chỗ người dùng tự nhập.
 */
const isOwn = (s: Session, p: Place) => has(s) && !isAutoPlace(s) && !(s.campus && !s.room && (s.campus === p.campus || !s.taken));

/** Những buổi người dùng tự nhập khác với MyDTU. */
export const ownPlaces = (c: ClassRoom, places: Places): string[] =>
  c.sessions.flatMap((s) => {
    const p = places.get(key(s));
    return p && isOwn(s, p) && (s.campus !== p.campus || (s.room ?? "") !== p.room) ? [`${s.date.slice(8)}/${s.date.slice(5, 7)}: ${show(s)} → ${show(p)}`] : [];
  });

/** Ghi phòng, địa điểm theo MyDTU. Chỗ người dùng tự nhập thì giữ, trừ khi họ chọn thay (`all`). Trả về số buổi đã đổi. */
export function applyPlaces(c: ClassRoom, places: Places, all = false): number {
  let n = 0;
  for (const s of c.sessions) {
    const p = places.get(key(s));
    if (p === null && isAutoPlace(s)) {
      // Phòng ứng dụng điền lần trước không còn đúng với lịch.
      delete s.campus;
      delete s.room;
      delete s.auto;
      n++;
    }
    if (!p || (!all && isOwn(s, p))) continue;
    if (s.campus !== p.campus || (s.room ?? "") !== p.room) n++;
    s.campus = p.campus;
    s.room = p.room;
    s.auto = tag(p);
  }
  return n;
}

/** Lớp trong ứng dụng ứng với lớp trên MyDTU: cùng mã lớp và cùng học kỳ. */
export const findClass = (classes: ClassRoom[], code: string, term: string) =>
  classes.find((c) => !c.archived && compact(c.code) === compact(code) && termKey(c.term) === termKey(term));

/** "IB 404 F" → "IB404F", đúng cách ứng dụng ghi mã lớp. */
export const tidyCode = (code: string) => {
  const x = splitCode(code);
  return x ? `${x.code}${x.number}${/^\d/.test(x.section) ? " " : ""}${x.section.replace(/\s/g, "")}` : code.trim();
};

/** Quá ít sinh viên trùng thì có thể là lớp khác: không tự đánh dấu huỷ lớp hàng loạt. */
export const looksWrong = (c: ClassRoom, r: Roster) => diffRoster(c, r).overlap < 0.5;

export function updateClass(c: ClassRoom, f: Fetched, places: Places, joined: string, all = false) {
  applyRoster(c, f.roster, { removeMissing: true, removeSessions: true, joined });
  applyPlaces(c, places, all);
}

/** Liên kết tới trang nhập điểm của một cột, kèm chữ của liên kết và của hàng chứa nó. */
export interface GradeLink {
  href: string;
  texts: string[];
}
/** Cột trên MyDTU ứng với cột trong ứng dụng. Không chắc chắn (không có hoặc có hai) thì trả về null. */
export function findLink(links: GradeLink[], col: Pick<Column, "name">): GradeLink | null {
  const tidy = (t: string) => t.replace(/\(?\d+([.,]\d+)?\s*%\)?/g, " ").replace(/^\s*nhập điểm( cột)?\s*:?/i, " ").trim();
  const by = (same: (t: string) => boolean) => links.filter((l) => l.texts.map(tidy).some((t) => t && same(t)));
  const exact = by((t) => plain(t) === plain(col.name));
  const found = exact.length ? exact : by((t) => sameName(t, col.name));
  return found.length === 1 ? found[0] : null;
}

/** Trang nhập điểm của một cột. */
export interface GradePage {
  page: string;
  classId: string;
  /** Nút Upload Điểm đang bấm được. */
  open: boolean;
  /** Dòng chữ về hạn nhập điểm. */
  deadline: string;
  rows: { id: string; score: number | null }[];
  /** Trang vẫn là trang đã gắn file, chưa được gửi đi. */
  attached: boolean;
}

export interface Prepared {
  fill: Fill;
  warnings: string[];
  /** Lý do không cho đưa lên. */
  stop: string;
}

/** Đối chiếu file mẫu với lớp và điểm đang có trên trang, trước khi đưa lên. Ghi nhầm lớp hay nhầm cột thì phải chặn. */
export function prepare(c: ClassRoom, col: Column, t: Template, page: Pick<GradePage, "rows">): Prepared {
  const now = new Map(page.rows.map((r) => [r.id, r.score]));
  // File mẫu có thể để trống dù hệ thống đã có điểm: lấy điểm trên trang để biết ô nào bị ghi đè.
  const known = { ...t, rows: t.rows.map((r) => ({ ...r, current: now.get(r.id) ?? r.current })) };
  const fill = fillTemplate(c, known, col);
  const other = guessColumn(t, c.columns);
  const stop =
    t.code && compact(t.code) !== compact(c.code) ? `MyDTU trả về file của lớp ${t.code}.`
    : other && other.id !== col.id ? `MyDTU trả về file của cột ${other.name}.`
    : fill.rows.every((r) => r.score === null) ? "Chưa có điểm nào để đưa lên."
    : fill.blocked ? "Có điểm vượt mức tối đa."
    : "";
  const lost = fill.rows.filter((r) => r.score === null && (now.get(r.id) ?? null) !== null).length;
  return { fill, stop, warnings: [...fill.warnings, ...(lost ? [`${lost} sinh viên đang có điểm trên MyDTU nhưng trong ứng dụng thì chưa.`] : [])] };
}

/** Những sinh viên có điểm trên trang khác với điểm vừa đưa lên. */
export function mismatches(fill: Fill, page: Pick<GradePage, "rows">) {
  const now = new Map(page.rows.map((r) => [r.id, r.score]));
  return fill.rows.filter((r) => r.score !== null && Math.abs((now.get(r.id) ?? -1) - r.score) > 0.001);
}
