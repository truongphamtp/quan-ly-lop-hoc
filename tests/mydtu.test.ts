import { expect, test } from "vitest";
import { createClass, defaultRules, makeColumn } from "../src/core/classroom";
import { parseTemplate } from "../src/core/export";
import { applyPlaces, findClass, findLink, looksWrong, mismatches, ownPlaces, prepare, PlaceBook, readDate, readItem, readPlace, tidyCode, updateClass, type Fetched } from "../src/core/mydtu";
import { diffRoster } from "../src/core/roster";

const sv = (n: number) => ({ id: `SV${n}`, last: "Nguyễn Văn", first: `A${n}`, dob: "01/01/2005" });
const day = (d: number, facility = "") => ({ date: `2027-01-0${d}`, time: "13:00-15:00", facility });
const fetched = (dates = [day(4, "7"), day(5, "7"), day(6, "9"), day(7)], n = 4): Fetched => ({
  code: "IB404SA", name: "X", dates,
  roster: { code: "IB404SA", students: Array.from({ length: n }, (_, i) => sv(i)), sessions: dates.map(({ date, time }) => ({ date, time })), problems: [] } as Fetched["roster"],
});
const make = (f = fetched()) => createClass({ name: "X", code: f.code, term: "HK2 2026-2027", roster: f.roster, kind: "LEC", columns: [makeColumn("Chuyên cần", 10, "attendance")], rules: defaultRules() });
const item = (d: number, place: string, code = "IB 404 SA") => ({ id: `100_${d}_Giảng Đường`, subject: `${code} | Môn | ${place} | 13:00-15:00`, date: `2027-01-0${d}`, time: "13:00-15:00" });

test("đọc phòng và cơ sở", () => {
  const cases: [string, unknown][] = [
    ["P. 407, 209 Phan Thanh", { campus: "PT", room: "407" }],
    ["P. 504, Hòa Khánh Nam - Tòa Nhà E", { campus: "HKN", room: "504 E" }],
    ["P. Online 51, Online", { campus: "Online", room: "51" }],
    ["Online", { campus: "Online", room: "" }],
    ["P. 702, 254 Nguyễn Văn Linh", { campus: "NVL", room: "702" }],
    ["P. 1, 78A Phan Văn Trị", { campus: "PVT", room: "1" }],
    ["P. A, Bệnh Viện TW Huế", { campus: "Bệnh Viện TW Huế", room: "A" }],
    ["", null],
    ["17:45", null],
  ];
  for (const [text, want] of cases) expect(readPlace(text), text).toEqual(want);
});

test("đọc buổi học và mã lớp", () => {
  expect(readItem({ id: "123_0_PM", subject: "MGT 396 N | Tranh Tài | P. 407, 209 Phan Thanh | 17:45-21:00", date: "2026-12-28", time: "00:00-00:00" }))
    .toEqual({ code: "MGT396N", classId: "123", date: "2026-12-28", time: "17:45-21:00", place: { campus: "PT", room: "407" } });
  expect(readItem({ id: "x", subject: "Họp khoa", date: "2026-12-28", time: "08:00-09:00" }).place).toBeNull();
  expect(readDate({ text: "31/12/2026 (13:00-15:00)", facility: "1142" })).toEqual({ date: "2026-12-31", time: "13:00-15:00", facility: "1142" });
  expect(readDate({ text: "--Chưa chọn--", facility: "" })).toBeNull();
  expect(["IB 404 F", "MGT 396 N", "IB404SA"].map(tidyCode)).toEqual(["IB404F", "MGT396N", "IB404SA"]);
});

test("phòng lấy từ chính buổi đó, mã phòng chỉ dùng cho tuần không đọc được", () => {
  const f = fetched();
  const book = new PlaceBook([f]);
  book.learn([item(4, "P. Online 51, Online"), item(4, "P. 1, 209 Phan Thanh", "IB 404 SC")]);
  expect(book.of(f, day(5))).toEqual({ campus: "Online", room: "51" });
  expect(book.missing().length).toBe(8);
  book.learn([item(5, "P. 52, 209 Phan Thanh"), item(6, "P. 504, Hòa Khánh Nam - Tòa Nhà E")], ["2027-01-04", "2027-01-10"]);
  expect(book.missing()).toEqual([]);
  expect(book.of(f, day(5))).toEqual({ campus: "PT", room: "52" });
  expect([...book.places(f).values()].map((p) => p?.room)).toEqual(["51", "52", "504 E", undefined]);
  expect(book.differences(f)).toEqual(["1 buổi có trong danh sách lớp nhưng không có trên Lịch dạy: 07/01 13:00-15:00"]);
});

test("ô ngày dạy không tải được, giờ lệch, buổi dời ngày, hai phòng cùng lúc", () => {
  const f = { ...fetched(), dates: [] };
  const book = new PlaceBook([f]);
  expect(book.missing().length).toBe(4);
  const late = { ...item(4, ""), subject: "IB 404 SA | Môn | P. 3, 209 Phan Thanh | 13:15-15:00" };
  book.learn([late, item(5, "P. 1, 209 Phan Thanh"), item(5, "P. 2, 209 Phan Thanh"), item(6, "P. 1, 209 Phan Thanh"), item(8, "P. 1, 209 Phan Thanh")], ["2027-01-04", "2027-01-10"]);
  expect(book.of(f, day(4))?.room).toBe("3");
  expect(book.of(f, day(5))).toBeUndefined();
  expect(book.differences(f).map((x) => x.replace(/ 13:.*/, ""))).toEqual([
    "1 buổi có trên Lịch dạy nhưng không có trong danh sách lớp: 08/01",
    "1 buổi có trong danh sách lớp nhưng không có trên Lịch dạy: 07/01",
    "1 buổi lệch giờ so với Lịch dạy: 04/01",
    "1 buổi chưa rõ phòng trên Lịch dạy: 05/01",
  ]);
  expect(readDate({ text: "4/1/2027 (7:00-9:00)", facility: "" })?.time).toBe("07:00-09:00");
});

test("chỉ có chữ trên lịch, không có ngày", () => {
  const f = fetched([day(4), day(5), day(8)]);
  const book = new PlaceBook([f]);
  const s = (room: string) => `IB 404 SA | Môn | P. ${room}, 209 Phan Thanh | 13:00-15:00`;
  book.learnTitles([s("1"), s("1")], "2027-01-04", "2027-01-05");
  book.learnTitles([s("2"), s("3")], "2027-01-08", "2027-01-08");
  expect([4, 5, 8].map((d) => book.of(f, day(d))?.room)).toEqual(["1", "1", undefined]);
});

test("đổi phòng thì cập nhật, chỗ tự nhập thì giữ", () => {
  const c = make();
  const at = (d: number, room: string) => [`2027-01-0${d} 13:00-15:00`, { campus: "PT", room }] as const;
  expect(applyPlaces(c, new Map([at(4, "1"), at(5, "1")]))).toBe(2);
  // Phòng do ứng dụng điền không khiến buổi đã bị huỷ được giữ lại.
  const empty = { ...fetched().roster, sessions: [{ date: "2027-01-09", time: "13:00-15:00" }] };
  expect(diffRoster(c, empty).keptSessions).toEqual([]);
  c.sessions[1].room = "tự nhập";
  expect(diffRoster(c, empty).keptSessions.map((s) => s.room)).toEqual(["tự nhập"]);
  c.sessions[2].campus = "QT";
  expect(applyPlaces(c, new Map([at(4, "2"), at(5, "2")]))).toBe(1);
  expect(c.sessions.map((s) => s.room)).toEqual(["2", "tự nhập", undefined, undefined]);
  // Lịch dạy không có buổi đó: bỏ phòng ứng dụng từng điền, giữ chỗ tự nhập.
  expect(applyPlaces(c, new Map([["2027-01-04 13:00-15:00", null], ["2027-01-05 13:00-15:00", null]]))).toBe(1);
  expect(c.sessions.map((s) => s.room)).toEqual([undefined, "tự nhập", undefined, undefined]);
});

test("đã chọn địa điểm mà chưa có phòng thì MyDTU điền tiếp", () => {
  const c = make();
  const p = (campus: string, room: string) => ({ campus, room });
  const all = new Map([4, 5, 6, 7].map((d) => [`2027-01-0${d} 13:00-15:00`, d < 6 ? p("Online", "46") : p("HKN", "504 E")] as const));
  Object.assign(c.sessions[0], { campus: "Online", taken: true });
  Object.assign(c.sessions[1], { campus: "Online", room: "12" });
  Object.assign(c.sessions[2], { campus: "Online" });
  Object.assign(c.sessions[3], { campus: "Online", taken: true });
  expect(ownPlaces(c, all)).toEqual(["05/01: 12 Online → 46 Online", "07/01: Online → 504 E HKN"]);
  applyPlaces(c, all);
  const now = () => c.sessions.map((s) => `${s.campus} ${s.room ?? ""}`.trim());
  expect(now()).toEqual(["Online 46", "Online 12", "HKN 504 E", "Online"]);
  applyPlaces(c, all, true);
  expect(now()).toEqual(["Online 46", "Online 46", "HKN 504 E", "HKN 504 E"]);
  expect(ownPlaces(c, all)).toEqual([]);
});

test("cập nhật lớp giữ điểm danh, bỏ buổi đã huỷ chưa có dữ liệu", () => {
  const c = make();
  c.sessions[0].taken = true;
  const f = fetched([day(5), day(6), day(8)], 3);
  updateClass(c, f, new Map([["2027-01-08 13:00-15:00", { campus: "PT", room: "9" }]]), "2027-01-05");
  expect(c.sessions.map((s) => s.date.slice(-1) + (s.room ?? ""))).toEqual(["4", "5", "6", "89"]);
  expect(c.students.find((s) => s.id === "SV3")!.status).not.toBe("active");
  expect(looksWrong(c, { ...f.roster, students: [sv(77), sv(78)] })).toBe(true);
});

test("tìm lớp theo mã và học kỳ", () => {
  const c = make();
  expect(findClass([c], "IB 404 SA", "Học kỳ 2, 2026-2027")).toBe(c);
  expect(findClass([c], "IB404SA", "HK1 2026-2027")).toBeUndefined();
  expect(findClass([{ ...c, archived: true }], "IB404SA", "HK2 2026-2027")).toBeUndefined();
});

test("tìm đúng cột điểm, không chắc thì không chọn", () => {
  const l = (href: string, ...texts: string[]) => ({ href, texts });
  const links = [l("a", "Nhập điểm", "Chuyên cần (10%)"), l("b", "Kiểm tra Giữa kỳ"), l("c", "Cuối kỳ")];
  expect(findLink(links, { name: "Chuyên cần" })?.href).toBe("a");
  expect(findLink(links, { name: "Giữa kỳ" })?.href).toBe("b");
  expect(findLink(links, { name: "Đồ án nhóm" })).toBeNull();
  expect(findLink([...links, l("d", "Giữa kỳ thi"), l("e", "Kiểm tra Giữa kỳ")], { name: "Giữa kỳ" })).toBeNull();
});

test("chặn nhầm lớp, nhầm cột và đối chiếu sau khi lưu", () => {
  const c = make();
  c.columns.push(makeColumn("Giữa kỳ", 20, "manual"));
  c.sessions.forEach((s) => (s.taken = true));
  const file = (name: string) => parseTemplate({ name: "Sheet1", rows: [["No.", "Student ID", "Last Name", "First Name", "% Grade", "Max Grade", "Grade"], ...c.students.map((s, i) => [i + 1, s.id, s.last, s.first, 10, 10, null])] }, name);
  const page = { rows: c.students.map((s, i) => ({ id: s.id, score: i ? null : 7 })) };
  const [cc, gk] = c.columns;
  const ok = prepare(c, cc, file("CLASS_IB404SA-Chuyen_can.xls"), page);
  expect(ok.stop).toBe("");
  expect(ok.warnings.join()).toContain("1 ô đã có điểm khác");
  expect(prepare(c, cc, file("CLASS_IB404SC-Chuyen_can.xls"), page).stop).toContain("IB404SC");
  expect(prepare(c, cc, file("CLASS_IB404SA-Giua_ky.xls"), page).stop).toContain("Giữa kỳ");
  expect(prepare(c, gk, file("CLASS_IB404SA-Giua_ky.xls"), page).stop).toContain("Chưa có điểm");
  expect(mismatches(ok.fill, page)).toHaveLength(4);
  expect(mismatches(ok.fill, { rows: c.students.map((s) => ({ id: s.id, score: 10 })) })).toEqual([]);
});
