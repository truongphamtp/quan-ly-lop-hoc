import { describe, expect, it } from "vitest";
import { produce } from "immer";
import { copyConfig, createClass, defaultRules, isClassRoom, makeColumn } from "../src/core/classroom";
import { applyRoster, codeFromName, diffRoster, parseRoster } from "../src/core/roster";
import { attendance, scoreStudent } from "../src/core/score";
import { buildSheet, fillTemplate, guessColumn, outputName, parseTemplate, recordExport } from "../src/core/export";
import type { ClassRoom, Mark, Sheet } from "../src/core/types";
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
  const rules = defaultRules();
  rules.bonusTargets = [{ columnId: gk.id, rate: 0.5 }, { columnId: bt.id, rate: 1 }];
  return createClass({ name: "Lớp thử", code: "IB404F", term: "", roster: roster(ids), columns: [cc, gk, bt], rules, exemptFirst: true });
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
    const c1 = produce(c0, (c) => applyRoster(c, roster(["104", "101", "103"]), { removeMissing: true, syncSessions: true, joined: "2027-01-08" }));
    expect(c1.students.map((s) => [s.id, s.status])).toEqual([["104", "active"], ["101", "active"], ["103", "active"], ["102", "withdrawn"]]);
    expect(c1.students[0].joined).toBe("2027-01-08");
    expect(diffRoster(c1, roster(["102"])).restored.map((s) => s.id)).toEqual(["102"]);
    const c2 = produce(c1, (c) => applyRoster(c, roster(["101", "102", "103", "104"]), { removeMissing: true, syncSessions: true, joined: "" }));
    expect(c2.students.every((s) => s.status === "active")).toBe(true);
    expect(attendance(c2, c2.students[1]).absent).toBe(1);
  });
  it("đổi lịch: thêm buổi mới, chỉ xoá buổi chưa có dữ liệu", () => {
    const c0 = make();
    mark(c0, "101", [null, "absent"]);
    const next = roster(["101", "102", "103"], ["31/12/2026", "20/02/2027"]);
    const d = diffRoster(c0, next);
    expect([d.newSessions.length, d.goneSessions.length, d.keptSessions.length]).toEqual([1, 2, 1]);
    const c1 = produce(c0, (c) => applyRoster(c, next, { removeMissing: true, syncSessions: true, joined: "" }));
    expect(c1.sessions.map((s) => s.date)).toEqual(["2026-12-31", "2027-01-07", "2027-02-20"]);
    expect(diffRoster(c0, roster(["101", "102", "103"], [])).goneSessions).toEqual([]);
  });
});

describe("chuyên cần", () => {
  it("ví dụ trong phương án: vắng buổi 1 miễn trừ, vắng 1, muộn 3 → 8", () => {
    const c = make();
    c.sessions.push(...c.sessions.map((s, i) => ({ ...s, id: `x${i}`, exempt: false })));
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
    mark(c, "102", [null, "absent"]);
    const t = template(["103", "102", "101"]);
    expect(guessColumn(t, c.columns)?.name).toBe("Chuyên cần");
    expect(t.weight).toBe(10);
    expect(fillTemplate(c, t, c.columns[0]).warnings[0]).toContain("3 buổi chưa điểm danh");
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

it("chép cấu hình bỏ dữ liệu chốt; dữ liệu qua JSON vẫn hợp lệ", () => {
  const c = make();
  c.columns[0].lock = { at: "", values: {} };
  expect(copyConfig(c).columns[0].lock).toBeUndefined();
  expect(isClassRoom(JSON.parse(JSON.stringify(c)))).toBe(true);
  expect(isClassRoom({ version: 1 })).toBe(false);
});

it("tạo lớp được từ cấu hình đã bị đóng băng", () => {
  const cfg = produce({ columns: [makeColumn("Chuyên cần", 10, "attendance")], rules: defaultRules() }, (d) => {
    d.columns.push(makeColumn("Giữa kỳ", 30));
    d.rules.bonusTargets.push({ columnId: "da-xoa", rate: 1 });
  });
  const c = createClass({ name: "A", code: "", term: "", roster: null, exemptFirst: true, ...cfg });
  expect([c.columns.length, c.rules.bonusTargets.length]).toEqual([2, 0]);
});
