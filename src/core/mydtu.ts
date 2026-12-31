/** Phần lấy dữ liệu từ MyDTU không đụng tới cửa sổ hay giao diện: hiểu chữ trên trang và ghi vào lớp. */
import type { ClassRoom, Session } from "./types";
import type { Roster } from "./roster";
import { applyRoster, diffRoster } from "./roster";
import { splitCode } from "./subjects";
import { termKey } from "./term";
import { plain } from "./util";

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
  const time = parts[parts.length - 1]?.match(/^\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}$/) ? parts.pop()!.replace(/\s/g, "") : x.time;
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
  return m ? { date: `${m[3]}-${two(m[2])}-${two(m[1])}`, time: `${m[4]}-${m[5]}`, facility: /^[1-9]\d*$/.test(x.facility) ? x.facility : "" } : null;
}

export interface Fetched {
  code: string;
  name: string;
  roster: Roster;
  /** Mã phòng của từng buổi, để suy ra các buổi cùng phòng mà không phải xem hết các tuần. */
  dates: NonNullable<ReturnType<typeof readDate>>[];
}

const key = (s: { date: string; time: string }) => `${s.date} ${s.time}`;
export type Places = Map<string, Place>;

/** Gom phòng đọc được từ Lịch dạy: theo buổi của lớp, và theo mã phòng. */
export class PlaceBook {
  private direct = new Map<string, Place>();
  private rooms = new Map<string, Place>();
  constructor(private list: Fetched[]) {}

  learn(items: CalendarItem[]) {
    for (const x of items.map(readItem)) {
      if (!x.place) continue;
      this.direct.set(`${x.code} ${key(x)}`, x.place);
      const d = this.list.find((f) => compact(f.code) === x.code)?.dates.find((y) => key(y) === key(x));
      if (d?.facility) this.rooms.set(d.facility, x.place);
    }
  }
  /**
   * Dự phòng khi chỉ đọc được chữ trên lịch, không có ngày: buổi của lớp trong tuần đó, đúng giờ đó.
   * Cùng tuần cùng giờ mà lịch ghi hai phòng khác nhau thì không đoán.
   */
  learnTitles(titles: string[], from: string, to: string) {
    const seen = titles.map((subject) => readItem({ id: "", subject, date: "", time: "" }));
    for (const f of this.list)
      for (const d of f.dates.filter((x) => x.date >= from && x.date <= to)) {
        const places = seen.filter((x) => x.place && x.code === compact(f.code) && x.time === d.time).map((x) => x.place!);
        if (places.length && places.every((p) => tag(p) === tag(places[0]))) this.direct.set(`${compact(f.code)} ${key(d)}`, places[0]);
      }
  }
  of(f: Fetched, s: { date: string; time: string }): Place | undefined {
    const d = f.dates.find((x) => key(x) === key(s));
    return this.direct.get(`${compact(f.code)} ${key(s)}`) ?? (d?.facility ? this.rooms.get(d.facility) : undefined);
  }
  /** Ngày của các buổi chưa biết phòng. */
  missing(): string[] {
    return this.list.flatMap((f) => f.dates.filter((d) => !this.of(f, d)).map((d) => d.date)).sort();
  }
  places(f: Fetched): Places {
    return new Map(f.roster.sessions.flatMap((s) => {
      const p = this.of(f, s);
      return p ? [[key(s), p] as const] : [];
    }));
  }
}

const tag = (p: Place) => `${p.campus}|${p.room}`;
/** Địa điểm do ứng dụng điền và người dùng chưa sửa. */
export const isAutoPlace = (s: Session) => !!s.auto && s.auto === tag({ campus: s.campus ?? "", room: s.room ?? "" });

/** Ghi phòng, địa điểm vào các buổi còn trống hoặc do ứng dụng điền. Chỗ người dùng tự nhập thì giữ. Trả về số buổi đã đổi. */
export function applyPlaces(c: ClassRoom, places: Places): number {
  let n = 0;
  for (const s of c.sessions) {
    const p = places.get(key(s));
    if (!p || ((s.campus || s.room) && !isAutoPlace(s))) continue;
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

export function updateClass(c: ClassRoom, f: Fetched, places: Places, joined: string) {
  applyRoster(c, f.roster, { removeMissing: true, removeSessions: true, joined });
  applyPlaces(c, places);
}
