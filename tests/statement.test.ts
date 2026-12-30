import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createClass, defaultRules, makeColumn } from "../src/core/classroom";
import { buildRows, fillForm, gradingCounts, gradingOf, guessTerm, myShare, nearHours, readForms, type Teacher } from "../src/core/statement";
import type { Column, Sheet } from "../src/core/types";

const cls = (code: string, n: number, kind = "LEC", columns: Column[] = [], name = "Nghiệp vụ xuất nhập khẩu") => {
  const c = createClass({
    name, code, term: "", kind, columns, rules: defaultRules(),
    roster: { code, problems: [], students: Array.from({ length: n }, (_, i) => ({ id: `${i}`, last: "", first: "", dob: "" })), sessions: [1, 2, 3].map((d) => ({ date: `2027-01-0${d}`, time: "13:00-15:00" })) },
  });
  c.sessions[0].taken = c.sessions[1].taken = true;
  return c;
};
const alone = () => ({ two: false, owner: true });
const average = (name: string, parts: string[]) => ({ ...makeColumn(name, 10, "average"), parts: parts.map((p) => ({ id: p, name: p, weight: 1 })) });

describe("phiếu kê khối lượng", () => {
  it("đoán học kỳ và nhận loại bài chấm theo tên cột", () => {
    expect(guessTerm("HK2 2026-2027")).toMatchObject({ semester: "2", year: "2026-2027" });
    expect(guessTerm("Học kỳ Hè 25-26")).toMatchObject({ semester: "Hè", year: "2025-2026" });
    expect(guessTerm("")).toMatchObject({ semester: "", year: "" });
    expect(["Kiểm tra thường kỳ", "KT thường kỳ 1", "Bài kiểm tra 2", "Kiểm tra giữa kỳ", "Thu hoạch cá nhân", "Bài thu hoạch nhóm", "Chuyên cần", "Phát biểu"].map(gradingOf))
      .toEqual(["test", "test", "test", null, "solo", "team", null, null]);
    expect(gradingCounts(cls("IB404A", 1, "LEC", [average("Thường kỳ", ["Bài 1", "Bài 2"]), average("Khác", ["Thu hoạch nhóm", "x"]), makeColumn("Thu hoạch cá nhân", 5)]))).toEqual({ test: 2, team: 1, solo: 1 });
  });

  it("chia đôi lớp hai người dạy: hai máy luôn cộng lại đủ lớp", () => {
    let extra = 0;
    for (let i = 0; i < 200; i++) {
      const c = { ...cls("IB404F", 1), id: `lop-${i}-${i * 7}` };
      const [a, b] = [true, false].map((owner) => myShare(c, 119, true, owner));
      expect(a + b).toBe(119);
      expect(Math.abs(a - b)).toBe(1);
      extra += a > b ? 1 : 0;
    }
    expect(extra).toBeGreaterThan(60);
    expect(extra).toBeLessThan(140);
    expect(myShare(cls("X1", 1), 120, true, true)).toBe(60);
  });

  it("không rõ tín chỉ thì giờ quy định lấy mức gần nhất với lịch, giờ thực tế theo giờ quy định", () => {
    expect([0, 4, 22, 22.5, 28, 37, 38, 60].map(nearHours)).toEqual([0, 15, 15, 30, 30, 30, 45, 45]);
    const c = cls("ZZZ999SA", 5);
    const hours = (e: object) => buildRows([c], { [`t:${c.id}`]: e }, alone).teaching.map((r) => [r.planned, r.actual, r.scheduled])[0];
    expect(hours({})).toEqual([15, 15, 6]);
    expect(hours({ planned: 30 })).toEqual([30, 30, 6]);
    expect(hours({ planned: 30, actual: 28 })).toEqual([30, 28, 6]);
  });

  it("mỗi lớp một dòng ở cả hai phiếu, tôn trọng chỗ sửa tay", () => {
    const test = [makeColumn("Kiểm tra thường kỳ", 10)];
    const classes = [cls("IB404SG", 58), cls("IB404SA", 35, "LEC", test), cls("IB404SC", 61, "LEC", test), cls("MGT396SC", 50, "PRJ", [], "Tranh tài giải pháp"), cls("ABC", 5, "")];
    const id = classes[1].id;
    const { teaching, grading } = buildRows(classes, { [`t:${id}`]: { qty: 34 }, "f:ib 404": { date: "2026-07-21", qty: 999 }, [`f:${classes[2].id}`]: { date: "2026-07-22", qty: 60 }, "g:ib 404:test": { off: true }, [`g:test:${id}`]: { off: false } }, alone);
    expect(teaching.map((r) => [r.part, r.code, r.number, r.classes, r.qty, r.planned, r.actual])).toEqual([
      [-1, "", "", "", 5, 15, 15], [0, "IB", "404", "SA", 34, 30, 30], [0, "IB", "404", "SC", 61, 30, 30], [0, "IB", "404", "SG", 58, 30, 30], [2, "MGT", "396", "SC", 50, 45, 45],
    ]);
    const ib = grading.filter((r) => r.code === "IB");
    expect(ib.map((r) => [r.part, r.what, r.classes, r.qty, r.date, r.off])).toEqual([
      [0, "Kiểm tra thường kỳ", "SA", 34, "", false], [0, "Kiểm tra thường kỳ", "SC", 61, "", true],
      [1, "Kết thúc học phần", "SA", 34, "2026-07-21", false], [1, "Kết thúc học phần", "SC", 60, "2026-07-22", false], [1, "Kết thúc học phần", "SG", 58, "2026-07-21", false],
    ]);
    expect(grading.find((r) => r.code === "MGT")).toMatchObject({ off: true });
  });

  it.skipIf(!existsSync("src-tauri/target/debug/sheet"))("điền đúng ô của mẫu trường, thêm dòng khi hết hàng", () => {
    const sheets = JSON.parse(execFileSync("src-tauri/target/debug/sheet", ["read-all"], { input: readFileSync("src-tauri/templates/phieu-ke.xlsx") }).toString()) as Sheet[];
    const f = readForms(sheets);
    const t: Teacher = { lecturer: "Nguyễn A", gvCode: "123", degree: "Thạc sĩ", position: "Giảng viên", phone: "0900", contract: "Cơ hữu", school: "KT", faculty: "QTKD" };
    const many = Array.from({ length: 9 }, (_, i) => cls(`IB404S${i}`, 10 + i));
    const { teaching, grading } = buildRows([...many, cls("MGT396SC", 50, "PRJ")], { "f:ib 404": { date: "2026-07-21" } }, alone);
    const term = { semester: "Hè", year: "2025-2026", rows: {} };
    const kl05 = fillForm(f.teaching, teaching, t, term);
    expect(kl05.cells).toMatchObject({ A5: "(Học kỳ Hè, Năm học 2025-2026)", C2: "KT", C3: "QTKD", D6: 123, L6: "Thạc sĩ", D7: "Nguyễn A", L7: "0900", D8: "Giảng viên", L8: "Cơ hữu" });
    expect(kl05.sections.map((s) => [s.first, s.last, s.total, s.rows.length])).toEqual([[13, 20, 21, 9], [25, 28, 29, 0], [33, 36, 37, 1]]);
    expect(kl05.sections.map((s) => s.sums)).toEqual([["F", "G", "H"], ["F", "G", "H"], ["F", "G", "H"]]);
    expect(kl05.sections[0].rows[0]).toEqual({ A: "IB", B: 404, C: "S0", D: expect.any(String), E: "LEC", F: 10, G: 30, H: 30 });
    const kl06 = fillForm(f.grading, grading, t, term);
    expect(kl06.cells).toMatchObject({ C2: "KT", D8: 123, I8: "Thạc sĩ", D9: "Nguyễn A", I9: "0900", D10: "Giảng viên", I10: "Cơ hữu" });
    expect(kl06.sections[1]).toMatchObject({ first: 31, last: 43, total: 44, sums: ["G"] });
    expect(kl06.sections[1].rows[0]).toMatchObject({ A: "IB", C: "S0", E: "Kết thúc học phần", F: { number: 46224, like: "F31" }, G: 10 });
    const typed = fillForm(f.grading, grading.map((r) => ({ ...r, date: "21/7/2026" })), t, term);
    expect(typed.sections[1].rows[0].F).toEqual({ number: 46224, like: "F31" });

    // Ghi thật ra file rồi đọc lại: mỗi phiếu vẫn là một trang tính, dòng thêm vào nằm trong đúng mục.
    const out = execFileSync("src-tauri/target/debug/sheet", ["fill", "src-tauri/templates/phieu-ke.xlsx"], { input: JSON.stringify([kl05, kl06]) });
    const back = JSON.parse(execFileSync("src-tauri/target/debug/sheet", ["read-all"], { input: out }).toString()) as Sheet[];
    expect(back.map((s) => s.name)).toEqual(["Chấm bài", "Khối lượng GV"]);
    expect(back[1].rows.slice(12, 21).map((r) => r[2])).toEqual(many.map((_, i) => `S${i}`));
    const again = readForms(back);
    expect(again.teaching.sections[2].rows.map((r) => back[1].rows[r][0]).filter(Boolean)).toEqual(["MGT"]);
    expect(again.teaching.found).toMatchObject({ lecturer: "Nguyễn A", gvCode: "123", school: "KT", contract: "Cơ hữu" });
    expect(back[0].rows[again.grading.sections[1].sumRow][6]).toBe(126);
    expect(() => readForms(sheets.slice(0, 1))).toThrow("hai phiếu");
  });
});
