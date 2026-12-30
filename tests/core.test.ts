import { describe, expect, it } from "vitest";
import { produce } from "immer";
import { copyConfig, createClass, takeConfig, defaultRules, fromQll, groupByTerm, makeColumn, moveClass, readClass, sortClasses, toQll } from "../src/core/classroom";
import { applyRoster, codeFromName, diffRoster, parseRoster } from "../src/core/roster";
import { attendance, scoreStudent } from "../src/core/score";
import { buildSheet, fillTemplate, guessColumn, outputName, parseTemplate, recordExport } from "../src/core/export";
import type { ClassRoom, Mark, Sheet } from "../src/core/types";
import { buildPages, cellRef, dayPart, defaultHeader, defaultHours, presentCount, readLayout, weekday } from "../src/core/logbook";
import { attendanceSheet } from "../src/core/export";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { parseNum, plain, round } from "../src/core/util";

const rosterSheet = (ids: string[], dates = ["31/12/2026", "07/01/2027", "09/01/2027", "14/01/2027"]): Sheet => ({
  name: "Sheet1",
  rows: [
    ["STT", "Mã Sinh viên", "Họ lót", "Tên", "Ngày sinh", ...dates.map((d) => `${d}\r\n(13:00-15:00)`)],
    ...ids.map((id, i) => [i + 1, id, "Nguyễn Văn", `Tên${id}`, "01/01/2006", ...dates.map(() => null)]),
  ],
});
const roster = (ids: string[], dates?: string[]) => parseRoster(rosterSheet(ids, dates), "DiemDanh_IB404F.xls");

function make(ids = ["101", "102", "103"]): ClassRoom {
  const cc = makeColumn("Chuyên cần", 10, "attendance");
  const gk = makeColumn("Giữa kỳ", 30);
  const bt = makeColumn("Bài tập", 15);
  const rules = { ...defaultRules(), freeAbsences: 1 };
  rules.bonusTargets = [{ columnId: gk.id, rate: 0.5 }, { columnId: bt.id, rate: 1 }];
  return createClass({ name: "Lớp thử", code: "IB404F", term: "", roster: roster(ids), columns: [cc, gk, bt], rules });
}
const mark = (c: ClassRoom, sid: string, marks: (Mark | null)[]) =>
  marks.forEach((m, i) => m && ((c.marks[c.sessions[i].id] ??= {})[sid] = m));
const bonus = (c: ClassRoom, sid: string, points: number) =>
  c.bonuses.push({ id: String(c.bonuses.length), studentId: sid, sessionId: null, points, reason: "" });
const score = (c: ClassRoom, sid = "101") => scoreStudent(c, c.students.find((s) => s.id === sid)!);
const cell = (c: ClassRoom, i: number, sid = "101") => score(c, sid).cells[c.columns[i].id];

describe("tiện ích", () => {
  it("bỏ dấu, đọc số, làm tròn", () => {
    expect(plain("Đặng Thị Ẩn")).toBe("dang thi an");
    expect([parseNum("8,5"), parseNum("8.5"), parseNum(" ")]).toEqual([8.5, 8.5, null]);
    expect(parseNum("8,5a")).toBeNaN();
    expect(parseNum("-1")).toBeNaN();
    expect([round(8.45, 1), round(1.005, 2), round(8.44, 1)]).toEqual([8.5, 1.01, 8.4]);
  });
});

describe("danh sách lớp", () => {
  it("đọc sinh viên, buổi học và mã lớp", () => {
    const r = roster(["101", "102"]);
    expect(r.code).toBe("IB404F");
    expect(r.students[1]).toEqual({ id: "102", last: "Nguyễn Văn", first: "Tên102", dob: "01/01/2006" });
    expect(r.sessions[0]).toEqual({ date: "2026-12-31", time: "13:00-15:00" });
    expect(codeFromName("CLASS_IB404F-Chuyen_can (1).xls")).toBe("IB404F");
  });
  it("mã dạng số vẫn đọc đúng, mã trùng được báo", () => {
    const s = rosterSheet(["101", "101"]);
    s.rows[1][1] = 30200000001;
    expect(parseRoster(s, "a.xls").students[0].id).toBe("30200000001");
    expect(roster(["101", "101"]).problems).toHaveLength(1);
  });
  it("cập nhật: thêm, huỷ, khôi phục mà không mất dữ liệu", () => {
    const c0 = make();
    mark(c0, "102", [null, "absent"]);
    const c1 = produce(c0, (c) => applyRoster(c, roster(["104", "101", "103"]), { removeMissing: true, removeSessions: true, joined: "2027-01-08" }));
    expect(c1.students.map((s) => [s.id, s.status])).toEqual([["104", "active"], ["101", "active"], ["103", "active"], ["102", "withdrawn"]]);
    expect(c1.students[0].joined).toBe("2027-01-08");
    expect(diffRoster(c1, roster(["102"])).restored.map((s) => s.id)).toEqual(["102"]);
    const c2 = produce(c1, (c) => applyRoster(c, roster(["101", "102", "103", "104"]), { removeMissing: true, removeSessions: true, joined: "" }));
    expect(c2.students.every((s) => s.status === "active")).toBe(true);
    expect(attendance(c2, c2.students[1]).absent).toBe(1);
  });
  it("đổi lịch: thêm buổi mới, chỉ xoá buổi chưa có dữ liệu", () => {
    const c0 = make();
    mark(c0, "101", [null, "absent"]);
    const next = roster(["101", "102", "103"], ["31/12/2026", "20/02/2027"]);
    const d = diffRoster(c0, next);
    expect([d.newSessions.length, d.goneSessions.length, d.keptSessions.length]).toEqual([1, 2, 1]);
    const c1 = produce(c0, (c) => applyRoster(c, next, { removeMissing: true, removeSessions: true, joined: "" }));
    expect(c1.sessions.map((s) => s.date)).toEqual(["2026-12-31", "2027-01-07", "2027-02-20"]);
    expect(diffRoster(c0, roster(["101", "102", "103"], [])).goneSessions).toEqual([]);
  });
});

it("lớp mới không miễn trừ và không dùng điểm cộng", () => {
  expect(defaultRules()).toMatchObject({ freeAbsences: 0, bonusTargets: [] });
});

describe("chuyên cần", () => {
  it("cập nhật lịch: thêm buổi bổ sung, buổi cùng ngày khác giờ chỉ đổi giờ và giữ dữ liệu", () => {
    const at = (date: string, time: string) => ({ date, time });
    const c0 = createClass({ name: "L", code: "", term: "", columns: [], rules: defaultRules(), roster: { ...roster(["101"], []), sessions: [at("2027-01-04", "13:00-15:00"), at("2027-01-11", "13:00-15:00"), at("2027-01-25", "13:00-15:00")] } });
    c0.sessions.push({ id: "tay", date: "2027-01-16", time: "", taken: true });
    c0.marks.tay = { "101": "absent" };
    const file = { ...roster(["101"], []), sessions: [at("2027-01-04", "13:00-15:00"), at("2027-01-04", "15:15-17:15"), at("2027-01-11", "07:00-09:00"), at("2027-01-16", "09:15-11:15"), at("2027-01-18", "13:00-15:00"), at("2027-01-18", "13:00-15:00")] };
    const c1 = produce(c0, (c) => applyRoster(c, file, { removeMissing: true, removeSessions: false, joined: "" }));
    expect(c1.sessions.map((s) => `${s.date} ${s.time}`)).toEqual(["2027-01-04 13:00-15:00", "2027-01-04 15:15-17:15", "2027-01-11 07:00-09:00", "2027-01-16 09:15-11:15", "2027-01-18 13:00-15:00", "2027-01-25 13:00-15:00"]);
    expect([c1.sessions[2].id, c1.sessions[3].id, c1.marks.tay]).toEqual([c0.sessions[1].id, "tay", { "101": "absent" }]);
    const again = diffRoster(c1, file);
    expect([again.newSessions, again.retimed, again.goneSessions.length]).toEqual([[], [], 1]);
  });

  it("miễn lần nghỉ đầu, vắng thêm 1, muộn 3 → 8", () => {
    const c = make();
    c.sessions.push(...c.sessions.map((s, i) => ({ ...s, id: `x${i}` })));
    mark(c, "101", ["absent", "absent", "late", "late", "late"]);
    const a = attendance(c, c.students[0]);
    expect([a.absent, a.late, a.lateAsAbsent, a.score]).toEqual([2, 3, 1, 8]);
    c.rules.lateRemainder = "prorate";
    expect(attendance(c, c.students[0]).score).toBe(7.5);
    c.rules.latePerAbsence = 0;
    expect(attendance(c, c.students[0]).score).toBe(9);
  });
  it("có phép, không âm, và bỏ các buổi trước ngày vào lớp", () => {
    const c = make();
    c.rules.freeAbsences = 0;
    mark(c, "101", [null, "excused", "excused", "absent"]);
    expect(attendance(c, c.students[0]).score).toBe(9);
    c.rules.excused = 0.5;
    expect(attendance(c, c.students[0]).score).toBe(8);
    c.rules.absent = 50;
    expect(attendance(c, c.students[0]).score).toBe(0);
    c.students[0].joined = "2027-01-15";
    expect(attendance(c, c.students[0]).score).toBe(10);
  });
});

describe("miễn trừ theo số lần nghỉ của từng sinh viên", () => {
  const att = (c: ClassRoom, id: string) => attendance(c, c.students.find((s) => s.id === id)!);
  it("miễn lần nghỉ đầu của mỗi người, dù rơi vào buổi nào", () => {
    const c = make();
    mark(c, "101", ["absent"]);
    mark(c, "102", [null, null, "absent", "absent"]);
    mark(c, "103", [null, "absent"]);
    expect(["101", "102", "103"].map((id) => att(c, id).score)).toEqual([10, 9, 10]);
    expect(att(c, "102").waived).toEqual([c.sessions[2].id]);
    expect(att(c, "102").actual).toBe(2);
    c.rules.freeAbsences = 2;
    expect(att(c, "102").score).toBe(10);
    c.rules.freeAbsences = 0;
    expect(att(c, "102").score).toBe(8);
  });
  it("muộn không được miễn; có phép không bị trừ thì không tiêu lượt miễn", () => {
    const c = make();
    mark(c, "101", ["late", "late"]);
    mark(c, "102", ["excused", "absent"]);
    expect([att(c, "101").score, att(c, "102").score]).toEqual([9, 10]);
    c.rules.excused = 0.5;
    expect(att(c, "102").score).toBe(9);
  });
});

describe("điểm cộng", () => {
  it("ví dụ trong phương án: 4 điểm, giữa kỳ 9 (0,5) rồi bài tập 7 (1)", () => {
    const c = make();
    c.grades = { [c.columns[1].id]: { "101": 9 }, [c.columns[2].id]: { "101": 7 } };
    bonus(c, "101", 3);
    bonus(c, "101", 1);
    expect([cell(c, 1).final, cell(c, 2).final]).toEqual([10, 9]);
    expect(score(c).bonusLeft).toBe(0);
    bonus(c, "101", 5);
    expect([cell(c, 2).final, score(c).bonusLeft]).toEqual([10, 4]);
  });
  it("cột chưa có điểm gốc thì chờ, không nhảy sang cột sau", () => {
    const c = make();
    c.grades = { [c.columns[2].id]: { "101": 7 } };
    bonus(c, "101", 2);
    expect(cell(c, 2).final).toBe(7);
    expect([score(c).waitingFor, score(c).bonusLeft]).toEqual(["Giữa kỳ", 2]);
  });
  it("cột đã xuất giữ nguyên điểm; điểm cộng mới chỉ vào cột chưa xuất", () => {
    let c = make();
    const [, gk, bt] = c.columns;
    c.grades = { [gk.id]: { "101": 9 }, [bt.id]: { "101": 7 } };
    bonus(c, "101", 1);
    const t = template(["101"], "Giua_ky", 30);
    c = produce(c, (d) => recordExport(d, gk.id, fillTemplate(d, t, d.columns[1]), "x.xlsx"));
    expect(cell(c, 1)).toMatchObject({ final: 9.5, used: 1, locked: true, recalculated: null });
    c = produce(c, (d) => { bonus(d, "101", 2); });
    expect([cell(c, 1).final, cell(c, 2).final]).toEqual([9.5, 9]);
    c = produce(c, (d) => { d.grades[gk.id]["101"] = 5; });
    expect(cell(c, 1)).toMatchObject({ final: 9.5, recalculated: 5.5 });
  });
});

describe("cột trung bình và tổng", () => {
  it("tính theo trọng số bài, tuỳ chọn bài thiếu là 0", () => {
    const c = make();
    const col = c.columns[2];
    col.kind = "average";
    col.parts = [{ id: "p1", name: "B1", weight: 1 }, { id: "p2", name: "B2", weight: 2 }, { id: "p3", name: "B3", weight: 1 }];
    c.grades = { p1: { "101": 8 }, p2: { "101": 5 } };
    expect(cell(c, 2).final).toBe(6);
    col.missingAsZero = true;
    expect(cell(c, 2).final).toBe(4.5);
    expect(cell(c, 2, "102").final).toBeNull();
    // chuyên cần 10 × 10% + bài tập 4,5 × 15%
    expect(score(c).total).toBeCloseTo(1.675);
    expect(score(c).complete).toBe(false);
  });
});

const template = (ids: string[], col = "Chuyen_can", weight = 10, grade: string | null = null) =>
  parseTemplate(
    {
      name: "Sheet1",
      rows: [
        ["No.", "Student ID", "Username", "Last Name", "First Name", "Birth Date", "% Grade", "Max Grade", "Grade"],
        ...ids.map((id, i) => [i + 1, id, "u" + id, "Nguyễn Văn", "A", "01/01/2006", `${weight}.00`, "10.00", grade]),
      ],
    },
    `CLASS_IB404F-${col}.xls`,
  );

describe("xuất điểm", () => {
  it("chỉ đổi cột Grade, giữ mọi ô khác và thứ tự dòng", () => {
    const c = make();
    mark(c, "102", [null, "absent", "absent"]);
    const t = template(["103", "102", "101"]);
    expect(guessColumn(t, c.columns)?.name).toBe("Chuyên cần");
    expect(t.weight).toBe(10);
    expect(fillTemplate(c, t, c.columns[0]).warnings[0]).toContain("4 buổi chưa điểm danh");
    c.sessions.forEach((x) => (x.taken = true));
    const f = fillTemplate(c, t, c.columns[0]);
    expect([f.warnings, f.blocked]).toEqual([[], false]);
    const out = buildSheet(t, f, false, 1);
    expect(out.rows.slice(1).map((r) => r[8])).toEqual([10, 9, 10]);
    expect(out.rows.map((r) => r.slice(0, 8))).toEqual(t.sheet.rows.map((r) => r.slice(0, 8)));
    expect(t.sheet.rows[1][8]).toBeNull();
    expect(buildSheet(t, f, true, 1).rows[2][8]).toBe("9.0");
    expect(outputName(t)).toBe("CLASS_IB404F-Chuyen_can.xlsx");
  });
  it("cảnh báo lệch danh sách, thiếu điểm, sai trọng số, sai lớp", () => {
    const c = make();
    c.code = "IB999";
    c.grades = { [c.columns[1].id]: { "101": 8 } };
    const f = fillTemplate(c, template(["101", "102", "999"], "Giua_ky", 20, "5.00"), c.columns[1]);
    expect(f.rows.map((r) => r.issue)).toEqual([null, "missing", "unknown"]);
    expect(f.warnings).toHaveLength(6);
    expect(f.blocked).toBe(false);
  });
  it("chặn khi điểm vượt mức hoặc không có điểm nào; từ chối file danh sách", () => {
    const c = make();
    expect(fillTemplate(c, template(["101"]), c.columns[1]).blocked).toBe(true);
    c.columns[1].max = 100;
    c.grades = { [c.columns[1].id]: { "101": 80 } };
    expect(fillTemplate(c, template(["101"]), c.columns[1]).blocked).toBe(true);
    expect(() => parseTemplate(rosterSheet(["101"]), "a.xls")).toThrow("Grade");
  });
});

it("chép cấu hình bỏ dữ liệu chốt", () => {
  const c = make();
  c.columns[0].lock = { at: "", values: {} };
  expect(copyConfig(c).columns[0].lock).toBeUndefined();
});

describe("sao lưu .qll và dữ liệu bản cũ", () => {
  const v1 = (exempt: boolean) => {
    const { archived: _, ...c } = JSON.parse(JSON.stringify(make()));
    delete c.rules.freeAbsences;
    return JSON.stringify({ ...c, version: 1, sessions: c.sessions.map((s: object, i: number) => ({ ...s, exempt: exempt && i === 0 })) });
  };
  it("lưu ra rồi đọc lại y nguyên; từ chối file lạ", () => {
    const c = make();
    expect(fromQll(toQll([c]))).toEqual([c]);
    expect([fromQll("{}"), fromQll("abc"), fromQll("null"), readClass('{"version":2}')]).toEqual([null, null, null, null]);
  });
  it("mở được lớp và file .json của bản 0.1", () => {
    const c = readClass(v1(true))!;
    expect([c.version, c.archived, c.rules.freeAbsences, "exempt" in c.sessions[0]]).toEqual([2, false, 1, false]);
    expect(fromQll(v1(false))![0].rules.freeAbsences).toBe(0);
  });
});

it("gom lớp theo học kỳ, bỏ qua khác biệt hoa thường và khoảng trắng", () => {
  const a = ["HK2 2026-2027", "hk2  2026-2027 ", "HK1 2026-2027", ""].map((term) => ({ ...make(), term }));
  expect(groupByTerm(a).map((g) => [g.term, g.classes.length])).toEqual([["HKII 2026-2027", 2], ["HKI 2026-2027", 1], ["", 1]]);
});

it("tạo lớp được từ cấu hình đã bị đóng băng", () => {
  const cfg = produce({ columns: [makeColumn("Chuyên cần", 10, "attendance")], rules: defaultRules() }, (d) => {
    d.columns.push(makeColumn("Giữa kỳ", 30));
    d.rules.bonusTargets.push({ columnId: "da-xoa", rate: 1 });
  });
  const c = createClass({ name: "A", code: "", term: "", roster: null, ...cfg });
  expect([c.columns.length, c.rules.bonusTargets.length]).toEqual([2, 0]);
});

describe("sổ đầu bài", () => {
  const ses = (time: string, date = "2026-12-31") => ({ id: "x", date, time, taken: false });
  it("thứ, buổi và giờ suy từ lịch", () => {
    expect([weekday("2026-12-31"), weekday("2027-01-09"), weekday("2027-01-10")]).toEqual(["5", "7", "CN"]);
    expect(["07:00-09:00", "13:00-15:00", "17:45-21:00", ""].map((t) => dayPart(ses(t)))).toEqual(["morning", "afternoon", "evening", null]);
    expect(["07:00-09:00", "09:15-11:15", "13:00-15:00", "15:15-17:15", "07:00-10:15", "17:45-21:00", ""].map((t) => defaultHours(ses(t)))).toEqual([[1, 2], [3, 4], [1, 2], [3, 4], [1, 2, 3], [1, 2, 3], []]);
    expect([cellRef(12, 0), cellRef(0, 26)]).toEqual(["A13", "AA1"]);
  });
  it("số có mặt: muộn vẫn tính, người huỷ sau buổi đó vẫn tính", () => {
    const c = make();
    expect(presentCount(c, c.sessions[0])).toBeNull();
    c.sessions.forEach((s) => (s.taken = true));
    mark(c, "101", ["late", "absent", "excused"]);
    expect(c.sessions.map((s) => presentCount(c, s))).toEqual([3, 2, 2, 3]);
    Object.assign(c.students[1], { status: "withdrawn", withdrawn: "2027-01-08" });
    expect(c.sessions.map((s) => presentCount(c, s))).toEqual([3, 2, 1, 2]);
  });
  const bin = "src-tauri/target/debug/sheet";
  it.skipIf(!existsSync(bin))("nhận ra mẫu thật và chia trang", () => {
    const l = readLayout(JSON.parse(execFileSync(bin, ["read"], { input: readFileSync("src-tauri/templates/so-dau-bai.xlsx") }).toString()));
    expect(l.problems).toEqual([]);
    expect([l.rows.length, l.rows[0]]).toEqual([11, 12]);
    expect(l.head).toEqual({ subject: "J5", lecturer: "J6", subjectCode: "L5", classCode: "M5", page: "M3" });
    expect(l.cols).toEqual({ day: 0, date: 1, part: 3, hour: 4, total: 5, room: 6, campus: 7, present: 8, content: 9, note: 12 });
    const c = make();
    c.sessions = Array.from({ length: 14 }, (_, i) => ({ ...ses("13:00-15:00"), id: `s${i}` }));
    Object.assign(c.sessions[0], { campus: "HKN", room: "301", content: "Chương 1", taken: true });
    const h = defaultHeader(c, "Giảng Viên A");
    expect(h).toEqual({ lecturer: "Giảng Viên A", subject: "Lớp thử", subjectCode: "IB 404", classCode: "F" });
    const [a, b, ...rest] = buildPages(c, c.sessions, h, l);
    expect(rest).toEqual([]);
    expect(a).toMatchObject({ A13: "5", B13: "31/12/26", C13: "Sáng (M)\nChiều (A)\nTối     (E)", D13: { text: "o\ný\no", font: "Wingdings", size: 9 }, E13: "\u008c\u008d\u0083\n\u0084\u0085", F13: "2", G13: "301", H13: "HKN", I13: "3", J13: "Chương 1", M3: "Trang số: 01", M5: "Lớp: F" });
    expect(Object.keys(a).filter((k) => k.endsWith("14")).sort()).toEqual(["A14", "B14", "C14", "D14", "E14", "F14"]);
    expect([b.C23, b.D23]).toEqual([a.C13, { text: "o\no\no", font: "Wingdings", size: 9 }]);
    // Tổng giờ tính riêng từng trang: 11 và 3 buổi, mỗi buổi 2 giờ.
    expect([l.sum, a.F25, b.F25]).toEqual(["F25", "22", "6"]);
    expect([b.M3, b.A15, b.A16]).toEqual(["Trang số: 02", "5", undefined]);
    // Mẫu mới để trống phần giá trị vẫn tìm đúng ô.
    for (const [r, k] of [[4, 9], [5, 9], [4, 11]]) l.grid[r][k] = null;
    expect(readLayout({ name: l.sheetName, rows: l.grid }).head).toEqual(l.head);
    expect(() => readLayout(rosterSheet(["1"]))).toThrow();
  });
});

it("bảng điểm danh gửi sinh viên: chỉ buổi đã điểm danh, không có ngày sinh", () => {
  const c = make();
  mark(c, "101", ["absent", "absent", "late"]);
  c.sessions.slice(0, 3).forEach((s) => (s.taken = true));
  const { rows } = attendanceSheet(c);
  expect(rows[0].slice(4, 8)).toEqual(["Buổi 1\n31/12/2026", "Buổi 2\n07/01/2027", "Buổi 3\n09/01/2027", "Vắng"]);
  expect(rows[1].slice(4)).toEqual(["V*", "V", "M", 2, 0, 1, 9]);
  expect(rows[0]).not.toContain("Điểm cộng");
  bonus(c, "101", 2);
  const plus = attendanceSheet(c).rows;
  expect([plus[0].slice(-2), plus[1].slice(-2)]).toEqual([["Điểm cộng", "Điểm chuyên cần"], [2, 9]]);
  expect(JSON.stringify(rows)).not.toContain("01/01/2006");
});

it("lấy thiết lập từ lớp khác mà không mất điểm đã nhập", () => {
  const make = (columns: ReturnType<typeof makeColumn>[]) => createClass({ name: "A", code: "", term: "", roster: null, columns, rules: defaultRules() });
  const avg = { ...makeColumn("Thường kỳ", 20, "average"), parts: [{ id: "p1", name: "Bài 1", weight: 1 }, { id: "p2", name: "Bài 2", weight: 2, byGroup: true }] };
  const from = make([makeColumn("Chuyên cần", 15, "attendance"), avg, makeColumn("Giữa kỳ", 25)]);
  from.rules = { ...from.rules, absent: 2, freeAbsences: 3, decimals: 2, bonusTargets: [{ columnId: from.columns[2].id, rate: 0.5 }] };
  const before = JSON.stringify(from);

  const c = make([
    makeColumn("Dự án", 30), makeColumn("giữa kỳ", 10, "average"), makeColumn("Bỏ đi", 5),
    { ...makeColumn("thường kỳ", 40, "average"), parts: [{ id: "q1", name: "bài 1", weight: 5 }, { id: "q3", name: "Bài 3", weight: 1 }, { id: "q4", name: "Bài 4", weight: 1 }] },
  ]);
  const [project, mid, , often] = c.columns;
  mid.parts = [{ id: "m1", name: "Bài 1", weight: 1 }];
  c.grades = { [project.id]: { s: 7 }, m1: { s: 8 }, q1: { s: 9 }, q3: { s: 6 } };
  const grades = JSON.stringify(c.grades);
  expect(takeConfig(c, from, { columns: true, attendance: false, bonus: true })).toEqual({ extra: ["Dự án"], fixed: ["giữa kỳ"] });
  expect(c.columns.map((x) => [x.name, x.weight, x.kind])).toEqual([["Chuyên cần", 15, "attendance"], ["thường kỳ", 20, "average"], ["giữa kỳ", 25, "average"], ["Dự án", 30, "manual"]]);
  expect(c.columns[1].id).toBe(often.id);
  expect(c.columns[1].parts.map((p) => [p.id === "p2" ? "trùng mã" : p.name, p.weight, !!p.byGroup])).toEqual([["bài 1", 1, false], ["Bài 2", 2, true], ["Bài 3", 1, false]]);
  expect(c.rules).toMatchObject({ absent: 1, freeAbsences: 0, decimals: 2, bonusTargets: [{ columnId: mid.id, rate: 0.5 }] });
  takeConfig(c, from, { columns: false, attendance: true, bonus: false });
  expect(c.rules).toMatchObject({ absent: 2, freeAbsences: 3 });
  expect(JSON.stringify(c.grades)).toBe(grades);
  expect(JSON.stringify(from)).toBe(before);
});

it("thứ tự lớp do người dùng kéo", () => {
  const mk = (id: string, term: string, archived = false) => ({ ...createClass({ name: id, code: id, term, roster: null, columns: [], rules: defaultRules() }), id, archived }) as ClassRoom;
  const all = [mk("a", "HK2"), mk("x", "HK1"), mk("b", "hk2 "), mk("c", "HK2"), mk("d", "HK2", true)];
  const move = (id: string, to: string, after: boolean) => moveClass(all, id, to, after).join("");
  expect([move("c", "a", false), move("a", "c", true), move("a", "b", true), move("b", "a", true)]).toEqual(["cxabd", "bxcad", "bxacd", "axbcd"]);
  // Không kéo sang học kỳ khác hay sang phần đã lưu trữ.
  expect([move("a", "x", true), move("a", "d", true), move("a", "a", true)]).toEqual(["axbcd", "axbcd", "axbcd"]);
  expect(sortClasses(all, ["c", "đã xoá", "a", "b", "d"]).map((c) => c.id).join("")).toBe("xcabd");
  expect(sortClasses(all, []).map((c) => c.id).join("")).toBe("axbcd");
});
